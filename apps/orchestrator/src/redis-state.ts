import {
  ATTACKBOX_KEYS,
  type AttackboxExpiredEvent,
  type AttackboxStateEntry,
  type AttackboxTarget,
  type AttackboxUpdatedEvent,
  decodeAttackboxState,
  decodeInstanceState,
  INSTANCE_KEYS,
  type InstanceExpiredEvent,
  type InstanceStateEntry,
  SANDBOX_KEY,
  type SandboxStatus,
} from '@flaghub/shared';
import type Redis from 'ioredis';
import type { Sandbox } from './profiles';
import type { AttackboxStore, InstanceStateStore } from './runtime';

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

export class RedisAttackboxStore implements AttackboxStore {
  constructor(private readonly redis: Redis) {}

  async all(): Promise<Map<string, AttackboxStateEntry>> {
    const raw = await this.redis.hgetall(ATTACKBOX_KEYS.state);
    const out = new Map<string, AttackboxStateEntry>();
    for (const [id, value] of Object.entries(raw)) {
      const entry = decodeAttackboxState(value);
      if (entry) out.set(id, entry);
    }
    return out;
  }

  async setTarget(attackboxId: string, target: AttackboxTarget, ttlSec: number): Promise<void> {
    await this.redis.set(ATTACKBOX_KEYS.target(attackboxId), JSON.stringify(target), 'EX', ttlSec);
  }

  async clear(attackboxId: string): Promise<void> {
    await this.redis.del(
      ATTACKBOX_KEYS.target(attackboxId),
      ATTACKBOX_KEYS.sessions(attackboxId),
      ATTACKBOX_KEYS.active(attackboxId),
    );
  }

  async touch(attackboxId: string, at: number): Promise<void> {
    await this.redis.set(ATTACKBOX_KEYS.active(attackboxId), String(at), 'EX', 7 * 24 * 3600);
  }

  async activity(attackboxId: string): Promise<{ sessions: number; lastActive: number | null }> {
    const [s, a] = await this.redis.mget(
      ATTACKBOX_KEYS.sessions(attackboxId),
      ATTACKBOX_KEYS.active(attackboxId),
    );
    const sessions = Number(s);
    const lastActive = Number(a);
    return {
      sessions: Number.isFinite(sessions) && sessions > 0 ? sessions : 0,
      lastActive: a !== null && Number.isFinite(lastActive) && lastActive > 0 ? lastActive : null,
    };
  }

  async publishExpired(event: AttackboxExpiredEvent): Promise<void> {
    await this.redis.publish(ATTACKBOX_KEYS.expiredChannel, JSON.stringify(event));
  }

  async publishUpdated(event: AttackboxUpdatedEvent): Promise<void> {
    await this.redis.publish(ATTACKBOX_KEYS.updatedChannel, JSON.stringify(event));
  }
}

/** Published at boot for the API (GET /meta, admin dashboard badge). */
export async function publishSandbox(
  redis: Redis,
  sandbox: Sandbox,
  now = new Date(),
): Promise<void> {
  const status: SandboxStatus = { ...sandbox, checkedAt: now.toISOString() };
  await redis.set(SANDBOX_KEY, JSON.stringify(status));
}
