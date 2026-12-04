import { Inject, Injectable, Logger } from '@nestjs/common';
import type Redis from 'ioredis';
import { REDIS } from '../redis/redis.module';

export interface HitResult {
  allowed: boolean;
  count: number;
  remaining: number;
  resetSec: number;
}

/** Fixed-window counters in Redis (INCR + PEXPIRE NX in one MULTI). */
@Injectable()
export class RateLimitService {
  private readonly logger = new Logger(RateLimitService.name);

  constructor(@Inject(REDIS) private readonly redis: Redis) {}

  async hit(key: string, limit: number, windowSec: number): Promise<HitResult> {
    try {
      const res = await this.redis
        .multi()
        .incr(key)
        .pexpire(key, windowSec * 1000, 'NX')
        .pttl(key)
        .exec();
      const count = Number(res?.[0]?.[1] ?? 0);
      const pttl = Number(res?.[2]?.[1] ?? windowSec * 1000);
      return {
        allowed: count <= limit,
        count,
        remaining: Math.max(0, limit - count),
        resetSec: Math.max(1, Math.ceil(pttl / 1000)),
      };
    } catch (err) {
      // Fail open: a Redis outage must not take the whole API down.
      this.logger.warn({ err, key }, 'Rate limiter unavailable, allowing request');
      return { allowed: true, count: 0, remaining: limit, resetSec: windowSec };
    }
  }
}
