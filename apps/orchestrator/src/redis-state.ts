import {
  decodeInstanceState,
  INSTANCE_KEYS,
  type InstanceExpiredEvent,
  type InstanceStateEntry,
} from '@flaghub/shared';
import type Redis from 'ioredis';
import type { InstanceStateStore } from './runtime';

/** Reads the API-owned state hash; malformed entries are skipped, never fatal. */
export class RedisInstanceState implements InstanceStateStore {
  constructor(private readonly redis: Redis) {}

  async all(): Promise<Map<string, InstanceStateEntry>> {
    const raw = await this.redis.hgetall(INSTANCE_KEYS.state);
    const out = new Map<string, InstanceStateEntry>();
    for (const [id, value] of Object.entries(raw)) {
      const entry = decodeInstanceState(value);
      if (entry) out.set(id, entry);
    }
    return out;
  }

  async publishExpired(event: InstanceExpiredEvent): Promise<void> {
    await this.redis.publish(INSTANCE_KEYS.expiredChannel, JSON.stringify(event));
  }
}
