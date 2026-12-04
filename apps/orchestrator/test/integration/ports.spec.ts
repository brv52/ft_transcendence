import { INSTANCE_KEYS } from '@flaghub/shared';
import type Redis from 'ioredis';
import { RedisPortPool } from '../../src/ports';
import { newId, redis } from './helpers';

const RANGE = Array.from({ length: 60 }, (_, i) => 41000 + i);

describe('RedisPortPool (real Redis)', () => {
  let r: Redis;
  let pool: RedisPortPool;

  beforeAll(() => {
    r = redis();
  });
  beforeEach(async () => {
    await r.flushdb();
    pool = new RedisPortPool(r, RANGE);
    await pool.reset(new Map());
  });
  afterAll(async () => {
    await r.flushdb();
    r.disconnect();
  });

  it('50 parallel allocations never hand out the same port twice', async () => {
    const ids = Array.from({ length: 50 }, newId);
    const ports = await Promise.all(ids.map((id) => pool.allocate(id)));
    expect(ports.every((p) => p !== null && RANGE.includes(p))).toBe(true);
    expect(new Set(ports).size).toBe(50);
    const owners = await pool.allocated();
    ports.forEach((p, i) => expect(owners.get(p!)).toBe(ids[i]));
    expect(await r.scard(INSTANCE_KEYS.freePorts)).toBe(10);
  });

  it('returns null once the range is exhausted', async () => {
    await Promise.all(RANGE.map(() => pool.allocate(newId())));
    expect(await pool.allocate(newId())).toBeNull();
  });

  it('release requires ownership: no double free, no stealing', async () => {
    const a = newId();
    const port = (await pool.allocate(a))!;
    expect(await pool.release(port, newId())).toBe(false);
    expect(await pool.release(port, a)).toBe(true);
    expect(await pool.release(port, a)).toBe(false);
    expect(await r.sismember(INSTANCE_KEYS.freePorts, String(port))).toBe(1);
    expect((await pool.allocated()).has(port)).toBe(false);
  });

  it('reset rebuilds the pool around ports still in use', async () => {
    const owner = newId();
    await pool.allocate(newId()); // stale allocation, wiped by reset
    await pool.reset(new Map([[41005, owner]]));
    expect([...(await pool.allocated())]).toEqual([[41005, owner]]);
    expect(await r.sismember(INSTANCE_KEYS.freePorts, '41005')).toBe(0);
    expect(await r.scard(INSTANCE_KEYS.freePorts)).toBe(RANGE.length - 1);
  });
});
