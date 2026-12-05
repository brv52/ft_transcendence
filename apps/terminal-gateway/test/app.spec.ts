import type { AddressInfo } from 'node:net';
import type { FastifyInstance } from 'fastify';
import WebSocket from 'ws';
import { buildApp } from '../src/app';
import { cookieName, CookieSigner } from '../src/auth';
import {
  ABX,
  fakeTtyd,
  MemoryStore,
  ORIGIN,
  OTHER_ABX,
  OTHER_TEAM,
  PASSWORD,
  SECRET,
  silent,
  TEAM,
  ticket,
  USER,
} from './helpers';

describe('terminal gateway', () => {
  let app: FastifyInstance;
  let store: MemoryStore;
  let ttyd: Awaited<ReturnType<typeof fakeTtyd>>;
  let base: string;
  let clock: number;

  beforeEach(async () => {
    ttyd = await fakeTtyd();
    store = new MemoryStore();
    store.targets.set(ABX, {
      teamId: TEAM,
      ip: '127.0.0.1',
      port: ttyd.port,
      user: 'hacker',
      password: PASSWORD,
    });
    clock = Date.parse('2026-12-04T10:00:00Z');
    app = buildApp({
      publicOrigins: [ORIGIN, 'https://localhost:8443'],
      ticketSecret: SECRET,
      maxSessions: 2,
      cookieTtlSec: 900,
      store,
      logger: silent,
      now: () => clock,
      heartbeatMs: 50,
    });
    await app.listen({ host: '127.0.0.1', port: 0 });
    base = `http://127.0.0.1:${(app.server.address() as AddressInfo).port}`;
  });
  afterEach(async () => {
    await app.close();
    await ttyd.close();
  });

  const get = (path: string, headers: Record<string, string> = {}) =>
    fetch(base + path, { headers, redirect: 'manual' });
  const signer = new CookieSigner(SECRET);
  const cookieFor = (
    over: Partial<{ sub: string; tid: string; abx: string; exp: number }> = {},
  ) => {
    const abx = over.abx ?? ABX;
    return `${cookieName(abx)}=${signer.sign({ sub: USER, tid: TEAM, abx, exp: clock / 1000 + 900, ...over })}`;
  };
  const exchange = async () => {
    const res = await get(`/terminal/${ABX}/?t=${await ticket()}`);
    return res.headers.get('set-cookie')!.split(';')[0]!;
  };

  describe('ticket exchange', () => {
    it('trades a valid ticket for a scoped, hardened cookie and a clean URL', async () => {
      const res = await get(`/terminal/${ABX}/?t=${await ticket()}`);
      expect(res.status).toBe(303);
      expect(res.headers.get('location')).toBe(`/terminal/${ABX}/`);
      expect(res.headers.get('referrer-policy')).toBe('no-referrer');
      const cookie = res.headers.get('set-cookie')!;
      expect(cookie).toMatch(new RegExp(`^${cookieName(ABX)}=[\\w-]+\\.[\\w-]+;`));
      for (const attr of [
        `Path=/terminal/${ABX}/`,
        'Max-Age=900',
        'HttpOnly',
        'Secure',
        'SameSite=Strict',
      ])
        expect(cookie).toContain(attr);
      const page = await get(`/terminal/${ABX}/`, { cookie: cookie.split(';')[0]! });
      expect(page.status).toBe(200);
      expect(await page.text()).toBe(`<html>ttyd /terminal/${ABX}/</html>`);
    });

    it('is single use', async () => {
      const t = await ticket();
      expect((await get(`/terminal/${ABX}/?t=${t}`)).status).toBe(303);
      const replay = await get(`/terminal/${ABX}/?t=${t}`);
      expect(replay.status).toBe(401);
      expect(replay.headers.get('set-cookie')).toBeNull();
      expect(await replay.text()).toContain('expired or was already used');
    });

    it('refuses expired, forged, mis-scoped or malformed tickets', async () => {
      const bad = [
        await ticket({}, { exp: Math.floor(Date.now() / 1000) - 10 }),
        await ticket({}, { secret: 'x'.repeat(48) }),
        await ticket({}, { iss: 'evil' }),
        await ticket({}, { aud: 'api' }),
        await ticket({ abx: OTHER_ABX }),
        await ticket({ sid: 'short' }),
        await ticket({ tid: 'not-a-uuid' }),
        'not.a.jwt',
      ];
      for (const t of bad)
        expect((await get(`/terminal/${ABX}/?t=${encodeURIComponent(t)}`)).status).toBe(401);
    });

    it('answers 404 when the box is gone or belongs to another team (no cookie is set)', async () => {
      store.targets.set(ABX, { ...store.targets.get(ABX)!, teamId: OTHER_TEAM });
      const res = await get(`/terminal/${ABX}/?t=${await ticket()}`);
      expect(res.status).toBe(404);
      expect(res.headers.get('set-cookie')).toBeNull();
      store.targets.clear();
      expect((await get(`/terminal/${ABX}/?t=${await ticket()}`)).status).toBe(404);
    });
  });

  describe('proxied pages', () => {
    it('injects the ttyd credential and strips client cookies and credentials', async () => {
      const cookie = await exchange();
      const res = await get(`/terminal/${ABX}/token`, {
        cookie: `${cookie}; fh_refresh=platform-secret`,
        authorization: 'Bearer platform-token',
        'x-forwarded-for': '6.6.6.6',
      });
      expect(res.status).toBe(200);
      expect(res.headers.get('cache-control')).toBe('no-store');
      const seen = ttyd.requests.at(-1)!;
      expect(seen.url).toBe(`/terminal/${ABX}/token`);
      expect(seen.headers.authorization).toBe(
        `Basic ${Buffer.from(`hacker:${PASSWORD}`).toString('base64')}`,
      );
      expect(seen.headers.cookie).toBeUndefined();
      expect(seen.headers['x-forwarded-for']).toBeUndefined();
    });

    it('needs a valid cookie for this box and this team', async () => {
      expect((await get(`/terminal/${ABX}/`)).status).toBe(401);
      expect(
        (await get(`/terminal/${ABX}/`, { cookie: `${cookieName(ABX)}=garbage` })).status,
      ).toBe(401);
      const forged = cookieFor().replace(/\.[\w-]+$/, '.AAAA');
      expect((await get(`/terminal/${ABX}/`, { cookie: forged })).status).toBe(401);
      // A cookie for another box, renamed: refused (the box id is signed in).
      const other = cookieFor({ abx: OTHER_ABX }).replace(cookieName(OTHER_ABX), cookieName(ABX));
      expect((await get(`/terminal/${ABX}/`, { cookie: other })).status).toBe(401);
      expect(
        (await get(`/terminal/${ABX}/`, { cookie: cookieFor({ exp: clock / 1000 - 1 }) })).status,
      ).toBe(401);
      expect(
        (await get(`/terminal/${ABX}/`, { cookie: cookieFor({ tid: OTHER_TEAM }) })).status,
      ).toBe(404);
      expect(ttyd.requests).toHaveLength(0);
    });

    it('slides the cookie once half its lifetime has passed', async () => {
      const cookie = await exchange();
      expect((await get(`/terminal/${ABX}/`, { cookie })).headers.get('set-cookie')).toBeNull();
      clock += 500_000;
      const res = await get(`/terminal/${ABX}/`, { cookie });
      expect(res.headers.get('set-cookie')).toContain('Max-Age=900');
      clock += 500_000; // the old cookie is now past its expiry
      expect((await get(`/terminal/${ABX}/`, { cookie })).status).toBe(401);
    });

    it('502 when ttyd does not answer; 405 for writes; 404 for bad ids; bare path redirects', async () => {
      const cookie = await exchange();
      await ttyd.close();
      const down = await get(`/terminal/${ABX}/`, { cookie });
      expect(down.status).toBe(502);
      expect(await down.text()).toContain('not answering');
      expect((await fetch(`${base}/terminal/${ABX}/`, { method: 'POST' })).status).toBe(405);
      expect((await get('/terminal/../../etc/passwd')).status).toBe(404);
      expect((await get('/terminal/not-a-uuid/')).status).toBe(404);
      expect((await get('/terminal/not-a-uuid')).status).toBe(404);
      const bare = await get(`/terminal/${ABX}?t=abc`);
      expect(bare.status).toBe(308);
      expect(bare.headers.get('location')).toBe(`/terminal/${ABX}/?t=abc`);
      expect(await (await get('/healthz')).json()).toEqual({ status: 'ok' });
    });
  });

  describe('WebSocket', () => {
    const open = (headers: Record<string, string>, path = `/terminal/${ABX}/ws`) =>
      new Promise<{ ws?: WebSocket; status?: number }>((resolve) => {
        const ws = new WebSocket(base.replace('http', 'ws') + path, ['tty'], { headers });
        ws.once('open', () => resolve({ ws }));
        ws.once('unexpected-response', (_req, res) => resolve({ status: res.statusCode }));
        ws.once('error', () => resolve({ status: -1 }));
      });
    const roundTrip = (ws: WebSocket, text: string) =>
      new Promise<string>((resolve) => {
        ws.once('message', (m) => resolve(m.toString()));
        ws.send(text);
      });

    it('proxies with the credential, counts sessions, enforces the cap, frees on close', async () => {
      const cookie = await exchange();
      const a = await open({ origin: ORIGIN, cookie });
      expect(await roundTrip(a.ws!, 'id')).toBe('echo:id');
      const seen = ttyd.requests.at(-1)!;
      expect(seen.headers.authorization).toBe(
        `Basic ${Buffer.from(`hacker:${PASSWORD}`).toString('base64')}`,
      );
      expect(seen.headers.cookie).toBeUndefined();
      expect(store.sessions.get(ABX)).toBe(1);
      const b = await open({ origin: ORIGIN, cookie });
      expect(b.ws).toBeDefined();
      expect((await open({ origin: ORIGIN, cookie })).status).toBe(429);
      expect(store.sessions.get(ABX)).toBe(2);
      a.ws!.close();
      b.ws!.close();
      // The decrement happens on the socket's close event; poll instead of a fixed sleep so the
      // assertion is not flaky under parallel test load.
      const deadline = Date.now() + 3000;
      while (store.sessions.get(ABX) !== 0 && Date.now() < deadline)
        await new Promise((r) => setTimeout(r, 20));
      expect(store.sessions.get(ABX)).toBe(0);
      expect(store.active.get(ABX)).toBe(clock);
    });

    it('renews the session counter while open; a store failure refuses the upgrade', async () => {
      const cookie = await exchange();
      const a = await open({ origin: ORIGIN, cookie });
      await new Promise((r) => setTimeout(r, 180));
      expect(store.heartbeats).toBeGreaterThanOrEqual(2);
      a.ws!.close();
      jest.spyOn(store, 'openSession').mockRejectedValueOnce(new Error('redis down'));
      expect((await open({ origin: ORIGIN, cookie })).status).toBe(500);
    });

    it('accepts any configured Origin (the platform is reached under several hosts)', async () => {
      const cookie = await exchange();
      const a = await open({ origin: 'https://localhost:8443', cookie });
      expect(await roundTrip(a.ws!, 'hi')).toBe('echo:hi');
      a.ws!.close();
    });

    it('refuses a foreign Origin, a missing or foreign cookie, and unknown paths', async () => {
      const cookie = await exchange();
      expect((await open({ origin: 'https://evil.example', cookie })).status).toBe(403);
      expect((await open({ cookie })).status).toBe(403);
      expect((await open({ origin: ORIGIN })).status).toBe(401);
      expect((await open({ origin: ORIGIN, cookie: cookieFor({ tid: OTHER_TEAM }) })).status).toBe(
        404,
      );
      expect((await open({ origin: ORIGIN, cookie }, `/terminal/${ABX}/other`)).status).toBe(404);
      expect((await open({ origin: ORIGIN, cookie }, '/elsewhere')).status).toBe(404);
      expect(store.sessions.get(ABX) ?? 0).toBe(0);
    });
  });
});
