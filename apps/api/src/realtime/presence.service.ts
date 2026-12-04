import { Inject, Injectable } from '@nestjs/common';
import { PRESENCE } from '@flaghub/shared';
import type Redis from 'ioredis';
import { REDIS } from '../redis/redis.module';

export const presenceKey = (userId: string) => `presence:user:${userId}`;
/** Users currently considered online; lets the sweep detect TTL expiries (no heartbeat). */
export const PRESENCE_ONLINE = 'presence:online';

/**
 * Presence (§11): `presence:user:<id>` with a 60 s TTL, refreshed by the client heartbeat. Every
 * transition reports whether it changed the user's state, so exactly one replica announces it
 * (SADD/SREM are atomic and return 1 only for the caller that made the change).
 */
@Injectable()
export class PresenceService {
  constructor(@Inject(REDIS) private readonly redis: Redis) {}

  /** Connect or heartbeat. Returns true when the user just came online. */
  async touch(userId: string): Promise<boolean> {
    const [, added] = (await this.redis
      .multi()
      .set(presenceKey(userId), '1', 'EX', PRESENCE.ttlSec)
      .sadd(PRESENCE_ONLINE, userId)
      .exec())!;
    return added![1] === 1;
  }

  /** Last socket closed. Returns true when the user just went offline. */
  async leave(userId: string): Promise<boolean> {
    const [, removed] = (await this.redis
      .multi()
      .del(presenceKey(userId))
      .srem(PRESENCE_ONLINE, userId)
      .exec())!;
    return removed![1] === 1;
  }

  /** Users whose heartbeat lapsed (crashed client, lost network); each is returned once. */
  async sweep(): Promise<string[]> {
    const members = await this.redis.smembers(PRESENCE_ONLINE);
    if (!members.length) return [];
    const alive = await this.redis.mget(...members.map(presenceKey));
    const gone: string[] = [];
    for (const [i, userId] of members.entries()) {
      if (alive[i] === null && (await this.redis.srem(PRESENCE_ONLINE, userId)) === 1)
        gone.push(userId);
    }
    return gone;
  }

  async online(userIds: string[]): Promise<Set<string>> {
    if (!userIds.length) return new Set();
    const vals = await this.redis.mget(...userIds.map(presenceKey));
    return new Set(userIds.filter((_, i) => vals[i] !== null));
  }
}
