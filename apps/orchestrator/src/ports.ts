import { INSTANCE_KEYS } from '@flaghub/shared';
import type Redis from 'ioredis';
import type { PortPool } from './runtime';

// SPOP + owner marker in one atomic step: a crash can never hand out a port twice.
const ALLOCATE = `
local p = redis.call('SPOP', KEYS[1])
if p then redis.call('SET', 'port:' .. p, ARGV[1]) end
return p`;

// Release only if the caller still owns the port: double frees and stale releases are no-ops.
const RELEASE = `
if redis.call('GET', KEYS[2]) == ARGV[2] then
  redis.call('DEL', KEYS[2])
  redis.call('SADD', KEYS[1], ARGV[1])
  return 1
end
return 0`;

/** Host port pool in Redis (§13.4): a free set plus `port:<n>` owner keys. */
export class RedisPortPool implements PortPool {
  constructor(
    private readonly redis: Redis,
    private readonly range: number[],
  ) {}

  async reset(inUse: Map<number, string>): Promise<void> {
    const tx = this.redis.multi().del(INSTANCE_KEYS.freePorts);
    const free = this.range.filter((p) => !inUse.has(p));
    if (free.length) tx.sadd(INSTANCE_KEYS.freePorts, ...free.map(String));
    for (const p of this.range) {
      const owner = inUse.get(p);
      if (owner) tx.set(INSTANCE_KEYS.port(p), owner);
      else tx.del(INSTANCE_KEYS.port(p));
    }
    await tx.exec();
  }

  async allocate(instanceId: string): Promise<number | null> {
    const p = (await this.redis.eval(ALLOCATE, 1, INSTANCE_KEYS.freePorts, instanceId)) as
      string | null;
    return p === null ? null : Number(p);
  }

  async release(port: number, instanceId: string): Promise<boolean> {
    const r = await this.redis.eval(
      RELEASE,
      2,
      INSTANCE_KEYS.freePorts,
      INSTANCE_KEYS.port(port),
      String(port),
      instanceId,
    );
    return r === 1;
  }

  async allocated(): Promise<Map<number, string>> {
    const owners = await this.redis.mget(...this.range.map((p) => INSTANCE_KEYS.port(p)));
    const out = new Map<number, string>();
    owners.forEach((owner, i) => {
      if (owner) out.set(this.range[i]!, owner);
    });
    return out;
  }
}
