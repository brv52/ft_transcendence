import { Inject, Injectable } from '@nestjs/common';
import { AUTH } from '@flaghub/shared';
import type Redis from 'ioredis';
import { createHash } from 'node:crypto';
import { REDIS } from '../redis/redis.module';

/**
 * Brute-force protection (§14.3): after N failures within the window for the same
 * account identifier + IP, that pair is locked for the window duration.
 */
@Injectable()
export class LockoutService {
  constructor(@Inject(REDIS) private readonly redis: Redis) {}

  private id(login: string, ip: string): string {
    return createHash('sha256')
      .update(`${login.trim().toLowerCase()}|${ip}`)
      .digest('hex')
      .slice(0, 32);
  }

  async isLocked(login: string, ip: string): Promise<boolean> {
    return (await this.redis.exists(`lockout:lock:${this.id(login, ip)}`)) === 1;
  }

  /** Records a failure; returns true when this failure triggered the lock. */
  async fail(login: string, ip: string): Promise<boolean> {
    const id = this.id(login, ip);
    const failKey = `lockout:fail:${id}`;
    const [[, count]] = (await this.redis
      .multi()
      .incr(failKey)
      .expire(failKey, AUTH.lockoutWindowSec, 'NX')
      .exec()) as [[Error | null, number], [Error | null, number]];
    if (count >= AUTH.lockoutMaxFailures) {
      await this.redis
        .multi()
        .set(`lockout:lock:${id}`, '1', 'EX', AUTH.lockoutWindowSec)
        .del(failKey)
        .exec();
      return true;
    }
    return false;
  }

  async reset(login: string, ip: string): Promise<void> {
    await this.redis.del(`lockout:fail:${this.id(login, ip)}`);
  }
}
