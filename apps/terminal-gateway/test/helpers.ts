import { createServer, type IncomingHttpHeaders, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { AttackboxTarget } from '@flaghub/shared';
import { SignJWT } from 'jose';
import pino from 'pino';
import { WebSocketServer } from 'ws';
import type { GatewayStore } from '../src/store';

export const SECRET = 's'.repeat(48);
export const ORIGIN = 'https://flaghub.test:8443';
export const ABX = '0b5b8c1e-3d0a-4f7e-9a51-6e2f8c9d1a01';
export const OTHER_ABX = '1c6c9d2f-4e1b-4a8f-8b62-7f3a9dae2b12';
export const USER = '2d7dae30-5f2c-4b90-9c73-8a4baebf3c23';
export const TEAM = '3e8ebf41-6a3d-4ca1-8d84-9b5cbfca4d34';
export const OTHER_TEAM = '4f9fca52-7b4e-4db2-9e95-ac6dcadb5e45';
export const silent = pino({ level: 'silent' });
export const PASSWORD = 'p'.padEnd(24, 'x');

export async function ticket(
  over: Record<string, unknown> = {},
  opts: { secret?: string; exp?: string | number; iss?: string; aud?: string } = {},
): Promise<string> {
  return new SignJWT({
    tid: TEAM,
    abx: ABX,
    sid: `sid-${Math.random().toString(16).slice(2)}-xxxxxxxx`,
    ...over,
  })
    .setProtectedHeader({ alg: 'HS256', typ: 'JWT' })
    .setSubject(USER)
    .setIssuer(opts.iss ?? 'flaghub')
    .setAudience(opts.aud ?? 'terminal')
    .setIssuedAt()
    .setExpirationTime(opts.exp ?? '60s')
    .sign(new TextEncoder().encode(opts.secret ?? SECRET));
}

export class MemoryStore implements GatewayStore {
  tickets = new Set<string>();
  targets = new Map<string, AttackboxTarget>();
  sessions = new Map<string, number>();
  active = new Map<string, number>();
  heartbeats = 0;
  async claimTicket(sid: string) {
    if (this.tickets.has(sid)) return false;
    this.tickets.add(sid);
    return true;
  }
  async target(abx: string) {
    return this.targets.get(abx) ?? null;
  }
  async openSession(abx: string, max: number, now: number) {
    const n = (this.sessions.get(abx) ?? 0) + 1;
    if (n > max) return null;
    this.sessions.set(abx, n);
    this.active.set(abx, now);
    return n;
  }
  async heartbeat(abx: string, now: number) {
    this.heartbeats += 1;
    this.active.set(abx, now);
  }
  async closeSession(abx: string, now: number) {
    const n = Math.max((this.sessions.get(abx) ?? 0) - 1, 0);
    this.sessions.set(abx, n);
    this.active.set(abx, now);
    return n;
  }
}

/** Stand-in ttyd: records request headers, answers pages, echoes WebSocket frames. */
export async function fakeTtyd(): Promise<{
  server: Server;
  port: number;
  requests: { url: string; headers: IncomingHttpHeaders }[];
  close: () => Promise<void>;
}> {
  const requests: { url: string; headers: IncomingHttpHeaders }[] = [];
  const server = createServer((req, res) => {
    requests.push({ url: req.url ?? '', headers: req.headers });
    if (
      req.headers.authorization !== `Basic ${Buffer.from(`hacker:${PASSWORD}`).toString('base64')}`
    ) {
      res.writeHead(401, { 'www-authenticate': 'Basic realm="ttyd"' });
      return res.end();
    }
    res.writeHead(200, { 'content-type': 'text/html' });
    res.end(`<html>ttyd ${req.url}</html>`);
  });
  const wss = new WebSocketServer({ noServer: true });
  server.on('upgrade', (req, socket, head) => {
    requests.push({ url: req.url ?? '', headers: req.headers });
    wss.handleUpgrade(req, socket, head, (ws) =>
      ws.on('message', (m) => ws.send(`echo:${m.toString()}`)),
    );
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  return {
    server,
    port: (server.address() as AddressInfo).port,
    requests,
    close: () =>
      new Promise((r) => {
        for (const c of wss.clients) c.terminate();
        server.closeAllConnections();
        server.close(() => r());
      }),
  };
}
