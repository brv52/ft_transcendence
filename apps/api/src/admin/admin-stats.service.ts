import { Inject, Injectable } from '@nestjs/common';
import type { AdminStats } from '@flaghub/shared';
import type { Redis } from 'ioredis';
import { SandboxService } from '../meta/sandbox.service';
import { PrismaService } from '../prisma/prisma.service';
import { PRESENCE_ONLINE } from '../realtime/presence.service';
import { REDIS } from '../redis/redis.module';

/** Dashboard counters (§10 GET /admin/stats); all cheap indexed counts. */
@Injectable()
export class AdminStatsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly sandbox: SandboxService,
    @Inject(REDIS) private readonly redis: Redis,
  ) {}

  async stats(): Promise<AdminStats> {
    const hourAgo = new Date(Date.now() - 3600_000);
    const [
      total,
      banned,
      online,
      teams,
      published,
      inReview,
      solves,
      lastHour,
      correctLastHour,
      activeInstances,
      openFlagShareAlerts,
      activeAttackboxes,
      sandbox,
    ] = await Promise.all([
      this.prisma.user.count(),
      this.prisma.user.count({ where: { bannedAt: { not: null } } }),
      this.redis.scard(PRESENCE_ONLINE),
      this.prisma.team.count(),
      this.prisma.challenge.count({ where: { state: 'PUBLISHED' } }),
      this.prisma.challenge.count({ where: { state: 'REVIEW' } }),
      this.prisma.solve.count(),
      this.prisma.submission.count({ where: { createdAt: { gte: hourAgo } } }),
      this.prisma.submission.count({ where: { createdAt: { gte: hourAgo }, correct: true } }),
      this.prisma.instance.count({ where: { status: { in: ['STARTING', 'RUNNING'] } } }),
      this.prisma.flagShareAlert.count({ where: { resolvedAt: null } }),
      this.prisma.attackbox.count({ where: { status: { in: ['STARTING', 'RUNNING'] } } }),
      this.sandbox.status(),
    ]);
    return {
      users: { total, banned, online },
      teams,
      challenges: { published, inReview },
      solves,
      submissions: { lastHour, correctLastHour },
      activeInstances,
      openFlagShareAlerts,
      activeAttackboxes,
      sandbox,
    };
  }
}
