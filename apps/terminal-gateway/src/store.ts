import { ATTACKBOX_KEYS, AttackboxTarget } from '@flaghub/shared';
import type Redis from 'ioredis';

/** Single-use ids outlive the 60 s ticket comfortably. */
export const TICKET_REPLAY_TTL_SEC = 120;
/** The session counter expires unless a live gateway keeps renewing it (crash safety). */
export const SESSIONS_TTL_SEC = 120;

// Open a session only below the cap: INCR, roll back above it. Returns the new count or -1.
const OPEN = `
local n = redis.call('INCR', KEYS[1])
if n > tonumber(ARGV[1]) then
  redis.call('DECR', KEYS[1])
  return -1
end
redis.call('EXPIRE', KEYS[1], ARGV[2])
redis.call('SET', KEYS[2], ARGV[3], 'EX', 604800)
return n`;

// Never below zero; the activity stamp starts the idle clock.
const CLOSE = `
local n = tonumber(redis.call('GET', KEYS[1]) or '0')
if n > 1 then
  redis.call('DECR', KEYS[1])
  redis.call('EXPIRE', KEYS[1], ARGV[2])
else
  redis.call('DEL', KEYS[1])
end
redis.call('SET', KEYS[2], ARGV[1], 'EX', 604800)
return math.max(n - 1, 0)`;

export interface GatewayStore {
  /** True the first time `sid` is seen. */
  claimTicket(sid: string): Promise<boolean>;
  target(attackboxId: string): Promise<AttackboxTarget | null>;
  /** New session count, or null when the box is at `max`. */
  openSession(attackboxId: string, max: number, now: number): Promise<number | null>;
  heartbeat(attackboxId: string, now: number): Promise<void>;
  closeSession(attackboxId: string, now: number): Promise<number>;
}

export class RedisGatewayStore implements GatewayStore {
  constructor(private readonly redis: Redis) {}

  async claimTicket(sid: string): Promise<boolean> {
    return (
      (await this.redis.set(ATTACKBOX_KEYS.ticket(sid), '1', 'EX', TICKET_REPLAY_TTL_SEC, 'NX')) ===
      'OK'
    );
  }

  async target(attackboxId: string): Promise<AttackboxTarget | null> {
    const raw = await this.redis.get(ATTACKBOX_KEYS.target(attackboxId));
    if (!raw) return null;
    try {
      const parsed = AttackboxTarget.safeParse(JSON.parse(raw));
      return parsed.success ? parsed.data : null;
    } catch {
      return null;
    }
  }

  async openSession(attackboxId: string, max: number, now: number): Promise<number | null> {
    const n = (await this.redis.eval(
      OPEN,
      2,
      ATTACKBOX_KEYS.sessions(attackboxId),
      ATTACKBOX_KEYS.active(attackboxId),
      String(max),
      String(SESSIONS_TTL_SEC),
      String(now),
    )) as number;
    return n < 0 ? null : n;
  }

  async heartbeat(attackboxId: string, now: number): Promise<void> {
    await this.redis
      .multi()
      .expire(ATTACKBOX_KEYS.sessions(attackboxId), SESSIONS_TTL_SEC)
      .set(ATTACKBOX_KEYS.active(attackboxId), String(now), 'EX', 604800)
      .exec();
  }

  async closeSession(attackboxId: string, now: number): Promise<number> {
    return (await this.redis.eval(
      CLOSE,
      2,
      ATTACKBOX_KEYS.sessions(attackboxId),
      ATTACKBOX_KEYS.active(attackboxId),
      String(now),
      String(SESSIONS_TTL_SEC),
    )) as number;
  }
}
