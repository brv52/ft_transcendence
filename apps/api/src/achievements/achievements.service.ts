import { Injectable, Logger } from '@nestjs/common';
import { type AchievementTier, categoryMasterAchievement, levelForXp } from '@flaghub/shared';
import type { Achievement } from '@prisma/client';
import { NotificationsService } from '../notifications/notifications.service';
import { PrismaService } from '../prisma/prisma.service';
import { isUniqueViolation } from '../prisma/transactions';
import { RealtimeService } from '../realtime/realtime.service';
import { solveAchievementCodes } from './criteria';

export type AchievementTrigger =
  | { kind: 'solve'; challengeId: string; flagName?: string }
  | { kind: 'team_join' }
  | { kind: 'twofa_enable' };

/**
 * `evaluate(userId, trigger)` (§12.4), called after a solve, a team join and enabling 2FA. Each
 * unlock is one transaction (UserAchievement + XpEvent + User.xp); the composite primary key makes
 * concurrent evaluations award it once. Then: `achievement:unlocked`, `xp:gained`, a notification.
 * Never throws: an achievement problem must not fail the action that triggered it.
 */
@Injectable()
export class AchievementsService {
  private readonly logger = new Logger(AchievementsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly notifications: NotificationsService,
    private readonly realtime: RealtimeService,
  ) {}

  async evaluate(userId: string, trigger: AchievementTrigger): Promise<string[]> {
    try {
      return await this.run(userId, trigger);
    } catch (err) {
      this.logger.error(`Achievement evaluation failed for ${userId}: ${String(err)}`);
      return [];
    }
  }

  private async run(userId: string, trigger: AchievementTrigger): Promise<string[]> {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { role: true },
    });
    // Admins never score, so they never earn achievements either.
    if (!user || user.role === 'ADMIN') return [];
    const codes =
      trigger.kind === 'solve'
        ? await this.solveCodes(userId, trigger.challengeId, trigger.flagName)
        : trigger.kind === 'team_join'
          ? ['TEAM_PLAYER']
          : ['SECURE'];
    if (codes.length === 0) return [];
    const candidates = await this.prisma.achievement.findMany({
      where: { code: { in: codes }, users: { none: { userId } } },
    });
    const unlocked: { a: Achievement; xp: number }[] = [];
    for (const a of candidates) {
      try {
        const xp = await this.prisma.$transaction(async (tx) => {
          await tx.userAchievement.create({ data: { userId, achievementId: a.id } });
          await tx.xpEvent.create({
            data: { userId, amount: a.xpReward, reason: 'ACHIEVEMENT', refId: a.id },
          });
          const u = await tx.user.update({
            where: { id: userId },
            data: { xp: { increment: a.xpReward } },
            select: { xp: true },
          });
          return u.xp;
        });
        unlocked.push({ a, xp });
      } catch (err) {
        if (!isUniqueViolation(err)) throw err; // awarded concurrently: nothing to do
      }
    }
    for (const { a, xp } of unlocked) {
      const view = {
        code: a.code,
        name: a.name,
        icon: a.icon,
        tier: a.tier as AchievementTier,
        xpReward: a.xpReward,
      };
      this.realtime.toUser(userId, 'achievement:unlocked', view);
      const level = levelForXp(xp);
      this.realtime.toUser(userId, 'xp:gained', {
        amount: a.xpReward,
        reason: 'ACHIEVEMENT',
        xp,
        level,
        levelUp: level > levelForXp(xp - a.xpReward),
      });
      await this.notifications.notify(userId, 'ACHIEVEMENT', view);
    }
    return unlocked.map(({ a }) => a.code);
  }

  private async solveCodes(
    userId: string,
    challengeId: string,
    flagName?: string,
  ): Promise<string[]> {
    const solve = await this.prisma.solve.findFirst({
      where: { challengeId, userId, ...(flagName ? { challengeFlag: { name: flagName } } : {}) },
      orderBy: { createdAt: 'desc' },
      include: {
        challengeFlag: { select: { name: true } },
        challenge: {
          include: { category: true, _count: { select: { flags: true } } },
        },
      },
    });
    if (!solve) return [];
    const { teamId, challenge } = solve;
    const [
      personalChallenges,
      teamHintUnlocks,
      instance,
      categoryPublished,
      categorySolvedByTeam,
      teamHolds,
    ] = await Promise.all([
      this.prisma.solve.findMany({
        where: { userId },
        distinct: ['challengeId'],
        select: { challengeId: true },
      }),
      this.prisma.hintUnlock.count({ where: { teamId, hint: { challengeId } } }),
      this.prisma.instance.findFirst({
        where: { teamId, challengeId, createdAt: { lte: solve.createdAt } },
        orderBy: { createdAt: 'desc' },
        select: { createdAt: true },
      }),
      this.prisma.challenge.count({
        where: { categoryId: challenge.categoryId, state: 'PUBLISHED' },
      }),
      this.prisma.challengeCompletion.count({
        where: { teamId, challenge: { categoryId: challenge.categoryId, state: 'PUBLISHED' } },
      }),
      this.prisma.solve.count({
        where: { teamId, challengeId, createdAt: { lte: solve.createdAt } },
      }),
    ]);
    return solveAchievementCodes({
      personalSolves: personalChallenges.length,
      firstBlood: solve.firstBlood,
      solvedAt: solve.createdAt,
      difficulty: challenge.difficulty,
      teamHintUnlocks,
      instanceStartedAt: instance?.createdAt ?? null,
      categoryCode: categoryMasterAchievement(challenge.category).code,
      categoryPublished,
      categorySolvedByTeam,
      flagName: solve.challengeFlag.name,
      flagCount: challenge._count.flags,
      completed: teamHolds >= challenge._count.flags,
      isLab: challenge.deployKind === 'LAB',
    });
  }
}
