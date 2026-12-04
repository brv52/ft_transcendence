import { Injectable } from '@nestjs/common';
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
import { fileUrl } from '../auth/user.mapper';
import { AppException } from '../common/errors/app.exception';
import { pageArgs, paginated } from '../common/http/pagination';
import { PrismaService } from '../prisma/prisma.service';
import { teamSummary } from '../teams/teams.service';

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
  constructor(private readonly prisma: PrismaService) {}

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

  async leaderboard(q: LeaderboardQuery): Promise<Paginated<LeaderboardRow>> {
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
    // Ranks are global (not within a search): players with strictly more XP, plus one.
    const ranks = await Promise.all(
      [...new Set(rows.map((r) => r.xp))].map(
        async (xp) =>
          [
            xp,
            (await this.prisma.user.count({ where: { ...ELIGIBLE, xp: { gt: xp } } })) + 1,
          ] as const,
      ),
    );
    const rankOf = new Map(ranks);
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
