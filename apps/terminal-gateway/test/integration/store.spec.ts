import { ATTACKBOX_KEYS } from '@flaghub/shared';
import Redis from 'ioredis';
import { RedisGatewayStore, SESSIONS_TTL_SEC } from '../../src/store';
import { ABX, TEAM } from '../helpers';

/** Real Redis (scripts/test-services.sh), a DB of its own. */
describe('RedisGatewayStore', () => {
  const r = new Redis({
    host: process.env.TEST_REDIS_HOST ?? '127.0.0.1',
    port: Number(process.env.TEST_REDIS_PORT ?? 56379),
    db: 11,
    maxRetriesPerRequest: 1,
  });
  const store = new RedisGatewayStore(r);
  beforeEach(() => r.flushdb());
  afterAll(async () => {
    await r.flushdb();
    r.disconnect();
  });

  it('claims a ticket id exactly once, even concurrently', async () => {
    const results = await Promise.all(Array.from({ length: 20 }, () => store.claimTicket('sid-1')));
    expect(results.filter(Boolean)).toHaveLength(1);
    expect(await r.ttl(ATTACKBOX_KEYS.ticket('sid-1'))).toBeGreaterThan(60);
  });

  it('reads only well-formed targets', async () => {
    expect(await store.target(ABX)).toBeNull();
    const t = {
      teamId: TEAM,
      ip: '10.0.0.2',
      port: 7681,
      user: 'hacker',
      password: 'p'.repeat(24),
    };
    await r.set(ATTACKBOX_KEYS.target(ABX), JSON.stringify(t));
    expect(await store.target(ABX)).toEqual(t);
    await r.set(ATTACKBOX_KEYS.target(ABX), JSON.stringify({ ...t, ip: 'evil.example' }));
    expect(await store.target(ABX)).toBeNull();
    await r.set(ATTACKBOX_KEYS.target(ABX), '{nope');
    expect(await store.target(ABX)).toBeNull();
  });

  it('caps sessions atomically, expires the counter unless renewed, never goes below zero', async () => {
    const opened = await Promise.all(
      Array.from({ length: 10 }, () => store.openSession(ABX, 4, 1000)),
    );
    expect(opened.filter((n) => n !== null)).toHaveLength(4);
    expect(await r.get(ATTACKBOX_KEYS.sessions(ABX))).toBe('4');
    expect(await r.ttl(ATTACKBOX_KEYS.sessions(ABX))).toBeLessThanOrEqual(SESSIONS_TTL_SEC);
    expect(await r.get(ATTACKBOX_KEYS.active(ABX))).toBe('1000');
    await store.heartbeat(ABX, 2000);
    expect(await r.get(ATTACKBOX_KEYS.active(ABX))).toBe('2000');
    for (let i = 3; i >= 0; i--) expect(await store.closeSession(ABX, 3000)).toBe(i);
    expect(await store.closeSession(ABX, 4000)).toBe(0);
    expect(await r.exists(ATTACKBOX_KEYS.sessions(ABX))).toBe(0);
    expect(await r.get(ATTACKBOX_KEYS.active(ABX))).toBe('4000');
  });
});
