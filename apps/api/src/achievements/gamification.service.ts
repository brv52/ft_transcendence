import { Inject, Injectable, Logger } from '@nestjs/common';
import {
  type AchievementStat,
  type AchievementTier,
  type LeaderboardQuery,
  type LeaderboardRow,
  levelProgress,
  type Paginated,
  type ProgressView,
  type UnlockedAchievement,
} from '@flaghub/shared';
import type { Achievement, Prisma } from '@prisma/client';
import type Redis from 'ioredis';
import { fileUrl } from '../auth/user.mapper';
import { AppException } from '../common/errors/app.exception';
import { pageArgs, paginated } from '../common/http/pagination';
import { PrismaService } from '../prisma/prisma.service';
import { REDIS } from '../redis/redis.module';
import { teamSummary } from '../teams/teams.service';

/**
 * The public leaderboard is polled by every open page: pages are cached briefly in Redis (shared
 * by replicas). XP, bans and renames show up within this delay.
 */
const LEADERBOARD_TTL_MS = 3000;

/** Players who can earn XP: admins never score; banned accounts are hidden everywhere public. */
const ELIGIBLE: Prisma.UserWhereInput = { bannedAt: null, role: { not: 'ADMIN' } };

const view = (a: Achievement) => ({
  code: a.code,
  name: a.name,
  description: a.description,
  icon: a.icon,
  tier: a.tier as AchievementTier,
  xpReward: a.xpReward,
});

/** Read side of gamification (§12.4): achievements, progress and the individual leaderboard. */
@Injectable()
export class GamificationService {
  private readonly logger = new Logger(GamificationService.name);
  private readonly inflight = new Map<string, Promise<Paginated<LeaderboardRow>>>();

  constructor(
    private readonly prisma: PrismaService,
    @Inject(REDIS) private readonly redis: Redis,
  ) {}

  async achievements(): Promise<AchievementStat[]> {
    const [rows, eligible] = await Promise.all([
      this.prisma.achievement.findMany({
        include: { _count: { select: { users: { where: { user: ELIGIBLE } } } } },
        orderBy: [{ xpReward: 'asc' }, { name: 'asc' }],
      }),
      this.prisma.user.count({ where: ELIGIBLE }),
    ]);
    return rows.map((a) => ({
      ...view(a),
      unlockedCount: a._count.users,
      unlockPct: eligible ? Math.round((a._count.users / eligible) * 1000) / 10 : 0,
    }));
  }

  async userAchievements(username: string): Promise<UnlockedAchievement[]> {
    const u = await this.prisma.user.findUnique({
      where: { username },
      select: {
        bannedAt: true,
        achievements: { include: { achievement: true }, orderBy: { unlockedAt: 'desc' } },
      },
    });
    if (!u || u.bannedAt) throw AppException.notFound('User not found');
    return u.achievements.map((ua) => ({
      ...view(ua.achievement),
      unlockedAt: ua.unlockedAt.toISOString(),
    }));
  }

  async progress(userId: string): Promise<ProgressView> {
    const u = await this.prisma.user.findUniqueOrThrow({
      where: { id: userId },
      select: { xp: true, xpEvents: { orderBy: { createdAt: 'desc' }, take: 10 } },
    });
    return {
      ...levelProgress(u.xp),
      recentXp: u.xpEvents.map((e) => ({
        amount: e.amount,
        reason: e.reason,
        refId: e.refId,
        createdAt: e.createdAt.toISOString(),
      })),
    };
  }

  /**
   * Global ranks (not within a search) for the XP values on a page: players with strictly more
   * XP, plus one. One grouped query instead of a count per value (the leaderboard is public and
   * polled, so it must stay cheap under load).
   */
  private async ranks(xps: number[]): Promise<Map<number, number>> {
    const rankOf = new Map<number, number>();
    if (xps.length === 0) return rankOf;
    const above = await this.prisma.user.groupBy({
      by: ['xp'],
      where: { ...ELIGIBLE, xp: { gt: Math.min(...xps) } },
      _count: { _all: true },
    });
    for (const xp of new Set(xps)) {
      const better = above.reduce((n, g) => (g.xp > xp ? n + g._count._all : n), 0);
      rankOf.set(xp, better + 1);
    }
    return rankOf;
  }

  async leaderboard(q: LeaderboardQuery): Promise<Paginated<LeaderboardRow>> {
    const key = `leaderboard:v:${q.page}:${q.pageSize}:${(q.q ?? '').toLowerCase()}`;
    try {
      const hit = await this.redis.get(key);
      if (hit) return JSON.parse(hit) as Paginated<LeaderboardRow>;
    } catch (err) {
      this.logger.warn({ err }, 'Leaderboard cache read failed');
    }
    let fill = this.inflight.get(key);
    if (!fill) {
      fill = this.computeLeaderboard(q)
        .then(async (page) => {
          await this.redis
            .set(key, JSON.stringify(page), 'PX', LEADERBOARD_TTL_MS)
            .catch(() => undefined);
          return page;
        })
        .finally(() => this.inflight.delete(key));
      this.inflight.set(key, fill);
    }
    return fill;
  }

  private async computeLeaderboard(q: LeaderboardQuery): Promise<Paginated<LeaderboardRow>> {
    const where: Prisma.UserWhereInput = {
      ...ELIGIBLE,
      ...(q.q ? { username: { contains: q.q, mode: 'insensitive' } } : {}),
    };
    const [rows, total] = await Promise.all([
      this.prisma.user.findMany({
        where,
        orderBy: [{ xp: 'desc' }, { username: 'asc' }],
        ...pageArgs(q),
        include: {
          membership: { include: { team: true } },
          _count: { select: { achievements: true } },
        },
      }),
      this.prisma.user.count({ where }),
    ]);
    const rankOf = await this.ranks(rows.map((r) => r.xp));
    return paginated(
      rows.map((u) => ({
        rank: rankOf.get(u.xp)!,
        user: { id: u.id, username: u.username, avatarUrl: fileUrl(u.avatarFileId) },
        team: u.membership ? teamSummary(u.membership.team) : null,
        xp: u.xp,
        level: levelProgress(u.xp).level,
        achievementsCount: u._count.achievements,
      })),
      total,
      q,
    );
  }
}
