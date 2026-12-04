import { Inject, Injectable } from '@nestjs/common';
import type Redis from 'ioredis';
import type { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { REDIS } from '../redis/redis.module';

const key = (userId: string) => `sv:${userId}`;
const TTL_SEC = 24 * 60 * 60;

/**
 * Session version (§14.3): stored durably on the user, cached in Redis. Bumping it invalidates
 * every access token issued before (their `sv` claim no longer matches).
 */
@Injectable()
export class SessionVersionService {
  constructor(
    private readonly prisma: PrismaService,
    @Inject(REDIS) private readonly redis: Redis,
  ) {}

  async get(userId: string): Promise<number | null> {
    const cached = await this.redis.get(key(userId));
    if (cached !== null) return Number(cached);
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { sessionVersion: true },
    });
    if (!user) return null;
    await this.redis.set(key(userId), String(user.sessionVersion), 'EX', TTL_SEC);
    return user.sessionVersion;
  }

  async bump(userId: string, tx?: Prisma.TransactionClient): Promise<number> {
    const user = await (tx ?? this.prisma).user.update({
      where: { id: userId },
      data: { sessionVersion: { increment: 1 } },
      select: { sessionVersion: true },
    });
    await this.redis.set(key(userId), String(user.sessionVersion), 'EX', TTL_SEC);
    return user.sessionVersion;
  }
}
