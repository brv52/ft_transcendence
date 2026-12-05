import type { IncomingMessage } from 'node:http';
import type { Duplex } from 'node:stream';
import type { AttackboxTarget } from '@flaghub/shared';
import Fastify, { type FastifyInstance, type FastifyReply } from 'fastify';
import httpProxy from 'http-proxy';
import type { Logger } from 'pino';
import {
  AuthError,
  type CookieClaims,
  cookieName,
  CookieSigner,
  readCookie,
  verifyTicket,
} from './auth';
import type { GatewayStore } from './store';

const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
const WS_PATH = new RegExp(`^/terminal/(${UUID})/ws(?:\\?.*)?$`);
export const HEARTBEAT_MS = 30_000;

export interface GatewayDeps {
  /** Origins the WebSocket handshake may come from (the page's own origin, under any served host). */
  publicOrigins: string[];
  ticketSecret: string;
  maxSessions: number;
  cookieTtlSec: number;
  store: GatewayStore;
  logger: Logger;
  now?: () => number;
  /** Session counter renewal (tests shorten it). */
  heartbeatMs?: number;
}

const basePath = (abx: string) => `/terminal/${abx}/`;
const basicAuth = (t: AttackboxTarget) =>
  `Basic ${Buffer.from(`${t.user}:${t.password}`).toString('base64')}`;
const targetUrl = (t: AttackboxTarget) => `http://${t.ip}:${t.port}`;

/** Plain-text page for every refusal: never a stack, never the reason in detail. */
const MESSAGES: Record<number, string> = {
  401: 'This terminal link has expired or was already used. Open the terminal again from FlagHub.',
  403: 'Forbidden.',
  404: 'This attackbox is not running.',
  405: 'Method not allowed.',
  429: 'Too many terminal sessions are open on this attackbox. Close one and retry.',
  502: 'The attackbox terminal is not answering yet. Retry in a few seconds.',
};

/**
 * Terminal gateway (§B5.2): `GET /terminal/<abx>/?t=<ticket>` exchanges a single-use 60 s ticket
 * for a signed cookie scoped to `/terminal/<abx>/`; every later request (page, assets, the ttyd
 * WebSocket) needs that cookie, and the WebSocket also the exact public Origin. The target address
 * and the ttyd credential come from Redis (written by the orchestrator), never from the client.
 */
export function buildApp(deps: GatewayDeps): FastifyInstance {
  const now = deps.now ?? Date.now;
  const nowSec = () => Math.floor(now() / 1000);
  const ticketKey = new TextEncoder().encode(deps.ticketSecret);
  const signer = new CookieSigner(deps.ticketSecret);
  const log = deps.logger;
  const proxy = httpProxy.createProxyServer({ xfwd: false, ws: true, proxyTimeout: 30_000 });
  proxy.on('error', (err, _req, res) => {
    log.warn({ err: err.message }, 'Upstream error');
    if (res && 'writeHead' in res && !res.headersSent) {
      res.writeHead(502, { 'content-type': 'text/plain; charset=utf-8' });
      res.end(MESSAGES[502]);
    } else if (res && 'destroy' in res) res.destroy();
  });
  proxy.on('proxyRes', (proxyRes) => {
    proxyRes.headers['cache-control'] = 'no-store';
    delete proxyRes.headers['www-authenticate'];
  });

  const app = Fastify({ logger: false, trustProxy: true, return503OnClosing: true });

  const fail = (reply: FastifyReply, code: number) =>
    reply
      .code(code)
      .header('cache-control', 'no-store')
      .type('text/plain; charset=utf-8')
      .send(MESSAGES[code] ?? 'Error');

  const setCookie = (reply: FastifyReply, claims: CookieClaims) =>
    reply.header(
      'set-cookie',
      `${cookieName(claims.abx)}=${signer.sign(claims)}; Path=${basePath(claims.abx)}; Max-Age=${deps.cookieTtlSec}; HttpOnly; Secure; SameSite=Strict`,
    );

  /** Target of a box, only if it belongs to the cookie's team. */
  const resolve = async (abx: string, teamId: string): Promise<AttackboxTarget | null> => {
    const t = await deps.store.target(abx);
    return t && t.teamId === teamId ? t : null;
  };

  /** Request headers for ttyd: no platform cookie or client credential ever reaches the box. */
  const upstreamHeaders = (req: IncomingMessage, t: AttackboxTarget): Record<string, string> => {
    delete req.headers.cookie;
    delete req.headers.authorization;
    delete req.headers['x-forwarded-for'];
    return { authorization: basicAuth(t) };
  };

  app.get('/healthz', async () => ({ status: 'ok' }));

  app.route({
    method: ['POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    url: '/terminal/*',
    handler: (_req, reply) => fail(reply, 405),
  });

  app.get<{ Params: { abx: string } }>(`/terminal/:abx`, (req, reply) => {
    const { abx } = req.params;
    if (!new RegExp(`^${UUID}$`).test(abx)) return fail(reply, 404);
    const q = req.url.indexOf('?');
    return reply.redirect(basePath(abx) + (q >= 0 ? req.url.slice(q) : ''), 308);
  });

  app.get<{ Params: { abx: string; '*': string }; Querystring: { t?: string } }>(
    '/terminal/:abx/*',
    async (req, reply) => {
      const { abx } = req.params;
      if (!new RegExp(`^${UUID}$`).test(abx)) return fail(reply, 404);

      // 1. Ticket exchange: single use, then a clean URL (the ticket never stays in history).
      if (typeof req.query.t === 'string') {
        try {
          const claims = await verifyTicket(req.query.t, ticketKey, abx);
          if (!(await deps.store.claimTicket(claims.sid))) throw new AuthError('replayed');
          if (!(await resolve(abx, claims.tid))) return fail(reply, 404);
          setCookie(reply, {
            sub: claims.sub,
            tid: claims.tid,
            abx,
            exp: nowSec() + deps.cookieTtlSec,
          });
          log.info(
            { event: 'ticket', userId: claims.sub, teamId: claims.tid, attackboxId: abx },
            'Terminal ticket used',
          );
          return reply
            .header('referrer-policy', 'no-referrer')
            .header('cache-control', 'no-store')
            .redirect(basePath(abx), 303);
        } catch (err) {
          if (err instanceof AuthError) {
            log.warn(
              { event: 'ticket-refused', reason: err.reason, attackboxId: abx },
              'Terminal ticket refused',
            );
            return fail(reply, 401);
          }
          throw err;
        }
      }

      // 2. Cookie: sliding expiry, the same team still owns the box.
      let claims: CookieClaims;
      try {
        claims = signer.verify(readCookie(req.headers.cookie, cookieName(abx)), abx, nowSec());
      } catch {
        return fail(reply, 401);
      }
      const target = await resolve(abx, claims.tid);
      if (!target) return fail(reply, 404);
      if (claims.exp - nowSec() < deps.cookieTtlSec / 2)
        setCookie(reply, { ...claims, exp: nowSec() + deps.cookieTtlSec });

      reply.hijack();
      const raw = reply.raw;
      for (const [k, v] of Object.entries(reply.getHeaders()))
        if (v !== undefined) raw.setHeader(k, v);
      proxy.web(req.raw, raw, {
        target: targetUrl(target),
        headers: upstreamHeaders(req.raw, target),
      });
    },
  );

  // WebSocket: cookie + exact Origin + session cap, then a byte pipe to ttyd.
  const refuse = (socket: Duplex, code: number, text: string) => {
    socket.end(`HTTP/1.1 ${code} ${text}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`);
  };
  app.server.on('upgrade', (req: IncomingMessage, socket: Duplex, head: Buffer) => {
    void (async () => {
      const m = WS_PATH.exec(req.url ?? '');
      if (!m) return refuse(socket, 404, 'Not Found');
      const abx = m[1]!;
      if (!req.headers.origin || !deps.publicOrigins.includes(req.headers.origin)) {
        log.warn(
          { event: 'ws-refused', reason: 'origin', origin: req.headers.origin, attackboxId: abx },
          'Terminal refused',
        );
        return refuse(socket, 403, 'Forbidden');
      }
      let claims: CookieClaims;
      try {
        claims = signer.verify(readCookie(req.headers.cookie, cookieName(abx)), abx, nowSec());
      } catch {
        return refuse(socket, 401, 'Unauthorized');
      }
      const target = await resolve(abx, claims.tid);
      if (!target) return refuse(socket, 404, 'Not Found');
      const count = await deps.store.openSession(abx, deps.maxSessions, now());
      if (count === null) return refuse(socket, 429, 'Too Many Requests');

      const who = { userId: claims.sub, teamId: claims.tid, attackboxId: abx };
      const started = now();
      log.info({ event: 'session-start', ...who, sessions: count }, 'Terminal session opened');
      const beat = setInterval(
        () => void deps.store.heartbeat(abx, now()).catch(() => undefined),
        deps.heartbeatMs ?? HEARTBEAT_MS,
      );
      beat.unref();
      let closed = false;
      const close = () => {
        if (closed) return;
        closed = true;
        clearInterval(beat);
        void deps.store
          .closeSession(abx, now())
          .then((left) =>
            log.info(
              { event: 'session-end', ...who, sessions: left, durationMs: now() - started },
              'Terminal session closed',
            ),
          )
          .catch(() => undefined);
      };
      socket.once('close', close);
      socket.once('error', close);
      proxy.ws(req, socket, head, {
        target: targetUrl(target),
        headers: upstreamHeaders(req, target),
      });
    })().catch((err: unknown) => {
      log.error({ err: String(err) }, 'Upgrade failed');
      refuse(socket, 500, 'Internal Server Error');
    });
  });

  app.addHook('onClose', async () => proxy.close());
  return app;
}
