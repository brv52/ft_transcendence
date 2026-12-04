import { Inject, Injectable } from '@nestjs/common';
import {
  type ChallengeListQuery,
  challengeValue,
  FIRST_BLOOD_XP,
  levelForXp,
  solveXp,
  type ChallengeCard,
  type ChallengeCardGuest,
  type ChallengeDetail,
  type ChallengeSolveRow,
  type HintUnlockResult,
  type SubmitResult,
} from '@flaghub/shared';
import type { ChallengeFlag, Prisma } from '@prisma/client';
import type { AuthUser } from '../auth/auth.types';
import { fileUrl } from '../auth/user.mapper';
import { FLAG_SHARE_ALERT_INCLUDE, toFlagShareAlertView } from '../admin/flag-share-alerts.service';
import { AchievementsService } from '../achievements/achievements.service';
import { AppException } from '../common/errors/app.exception';
import { APP_CONFIG } from '../config/config.module';
import type { AppConfig } from '../config/config.schema';
import { CtfConfigService } from '../ctf/ctf-config.service';
import { NotificationsService } from '../notifications/notifications.service';
import { PrismaService } from '../prisma/prisma.service';
import { RealtimeService } from '../realtime/realtime.service';
import { isUniqueViolation, serializable } from '../prisma/transactions';
import { ScoringService } from '../scoring/scoring.service';
import { TeamMembershipService } from '../teams/team-membership.service';
import { FLAG_ORDER } from './challenge-flags';
import { deploySummary, flagFormat, instanceTypeOf, toEndpoints } from './deployment';
import { FlagService } from './flag.service';

export type { SubmitResult };

const ACTIVE_INSTANCE = { in: ['STARTING', 'RUNNING'] } as Prisma.EnumInstanceStatusFilter;

class AlreadySolved extends Error {}

type ChallengeStats = Awaited<ReturnType<ScoringService['challengeStats']>>;

/** Per-flag player view; `value` falls back to the initial value for unscored (new) flags. */
function flagViews(
  flags: readonly ChallengeFlag[],
  stats: ChallengeStats,
  challengeId: string,
  solved: ReadonlySet<string>,
) {
  const st = stats.get(challengeId)?.flags;
  return flags.map((f) => ({
    name: f.name,
    label: f.label,
    value: st?.get(f.id)?.value ?? challengeValue(f, 0),
    solves: st?.get(f.id)?.solves ?? 0,
    solvedByMyTeam: solved.has(f.id),
  }));
}

const sum = (xs: readonly number[]) => xs.reduce((a, b) => a + b, 0);

/** Player-facing challenge reads, hint unlocks and the race-free submit (§12.3). */
@Injectable()
export class ChallengesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly flags: FlagService,
    private readonly scoring: ScoringService,
    private readonly ctf: CtfConfigService,
    private readonly memberships: TeamMembershipService,
    private readonly notifications: NotificationsService,
    private readonly realtime: RealtimeService,
    private readonly achievements: AchievementsService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  private async published(id: string) {
    const c = await this.prisma.challenge.findFirst({ where: { id, state: 'PUBLISHED' } });
    if (!c) throw AppException.notFound('Challenge not found');
    return c;
  }

  /** Guests see titles only (§9); players see values, solves and their team's progress. */
  async list(
    q: ChallengeListQuery,
    user?: AuthUser,
  ): Promise<ChallengeCardGuest[] | ChallengeCard[]> {
    const rows = await this.prisma.challenge.findMany({
      where: {
        state: 'PUBLISHED',
        ...(q.category ? { category: { slug: q.category } } : {}),
        ...(q.difficulty ? { difficulty: q.difficulty } : {}),
      },
      include: {
        category: true,
        flags: { orderBy: FLAG_ORDER },
        _count: { select: { files: true } },
      },
      orderBy: [{ category: { order: 'asc' } }, { title: 'asc' }],
    });
    // Within a category: cheapest first (Σ initial flag values), then title.
    const initial = (c: (typeof rows)[number]) => sum(c.flags.map((f) => f.initialValue));
    rows.sort(
      (a, b) =>
        a.category.order - b.category.order ||
        initial(a) - initial(b) ||
        a.title.localeCompare(b.title),
    );
    if (!user) {
      return rows.map((c) => ({
        id: c.id,
        slug: c.slug,
        title: c.title,
        category: c.category.slug,
        difficulty: c.difficulty,
      }));
    }
    const [stats, membership] = await Promise.all([
      this.scoring.challengeStats(false),
      this.memberships.find(user.id),
    ]);
    const solved = new Set(
      membership
        ? (
            await this.prisma.solve.findMany({
              where: { teamId: membership.teamId },
              select: { challengeFlagId: true },
            })
          ).map((s) => s.challengeFlagId)
        : [],
    );
    return rows
      .map((c) => {
        const flags = flagViews(c.flags, stats, c.id, solved);
        const completed = flags.length > 0 && flags.every((f) => f.solvedByMyTeam);
        const summary = deploySummary(c);
        return {
          id: c.id,
          slug: c.slug,
          title: c.title,
          category: c.category.slug,
          difficulty: c.difficulty,
          value: sum(flags.map((f) => f.value)),
          solves: stats.get(c.id)?.solves ?? 0,
          solvedByMyTeam: completed,
          instanceType: instanceTypeOf(c),
          hasFiles: c._count.files > 0,
          deployKind: summary.kind,
          security: summary.security,
          flags,
          completedByMyTeam: completed,
        };
      })
      .filter((c) =>
        q.status === 'solved'
          ? c.solvedByMyTeam
          : q.status === 'unsolved'
            ? !c.solvedByMyTeam
            : true,
      );
  }

  async detail(id: string, user: AuthUser): Promise<ChallengeDetail> {
    const c = await this.prisma.challenge.findFirst({
      where: { id, state: 'PUBLISHED' },
      include: {
        category: true,
        author: { select: { username: true } },
        hints: { orderBy: [{ order: 'asc' }, { id: 'asc' }] },
        files: { include: { file: true } },
        flags: { orderBy: FLAG_ORDER },
      },
    });
    if (!c) throw AppException.notFound('Challenge not found');
    const membership = await this.memberships.find(user.id);
    const teamId = membership?.teamId;
    const [stats, unlocks, teamSolves, instance] = await Promise.all([
      this.scoring.challengeStats(false),
      teamId
        ? this.prisma.hintUnlock.findMany({
            where: { teamId, hint: { challengeId: id } },
            select: { hintId: true },
          })
        : [],
      teamId
        ? this.prisma.solve.findMany({
            where: { challengeId: id, teamId },
            select: { challengeFlagId: true },
          })
        : [],
      teamId
        ? this.prisma.instance.findFirst({
            where: { challengeId: id, teamId, status: ACTIVE_INSTANCE },
          })
        : null,
    ]);
    const unlocked = new Set(unlocks.map((u) => u.hintId));
    const flags = flagViews(
      c.flags,
      stats,
      c.id,
      new Set(teamSolves.map((s) => s.challengeFlagId)),
    );
    const completed = flags.length > 0 && flags.every((f) => f.solvedByMyTeam);
    const deploy = deploySummary(c);
    const host = this.config.PUBLIC_HOST;
    const endpoints = instance?.status === 'RUNNING' ? toEndpoints(instance.endpoints, host) : [];
    return {
      id: c.id,
      slug: c.slug,
      title: c.title,
      description: c.description,
      category: { slug: c.category.slug, name: c.category.name, color: c.category.color },
      difficulty: c.difficulty,
      author: c.author?.username ?? null,
      value: sum(flags.map((f) => f.value)),
      solves: stats.get(c.id)?.solves ?? 0,
      solvedByMyTeam: completed,
      flagFormat: flagFormat(c.flagPrefix, c.flags),
      instanceType: instanceTypeOf(c),
      files: c.files.map(({ file: f }) => ({
        id: f.id,
        name: f.originalName,
        size: f.size,
        mime: f.mime,
        url: fileUrl(f.id),
      })),
      hints: c.hints.map((h) =>
        unlocked.has(h.id)
          ? { id: h.id, order: h.order, cost: h.cost, unlocked: true, content: h.content }
          : { id: h.id, order: h.order, cost: h.cost, unlocked: false },
      ),
      instance: instance
        ? {
            id: instance.id,
            status: instance.status,
            host,
            port: endpoints[0]?.port ?? null,
            expiresAt: instance.expiresAt.toISOString(),
            endpoints,
          }
        : null,
      deployKind: deploy.kind,
      security: deploy.security,
      flags,
      completedByMyTeam: completed,
      deploy,
    };
  }

  /** Solvers list; respects the scoreboard freeze for non-admins. */
  async solves(id: string, user: AuthUser): Promise<ChallengeSolveRow[]> {
    await this.published(id);
    const cutoff = user.role === 'ADMIN' ? null : await this.ctf.publicCutoff();
    const rows = await this.prisma.solve.findMany({
      where: { challengeId: id, ...(cutoff ? { createdAt: { lte: cutoff } } : {}) },
      include: {
        team: true,
        user: { select: { id: true, username: true } },
        challengeFlag: { select: { name: true, label: true } },
      },
      orderBy: { createdAt: 'asc' },
    });
    return rows.map((s) => ({
      team: { id: s.team.id, name: s.team.name, slug: s.team.slug },
      user: s.user,
      firstBlood: s.firstBlood,
      createdAt: s.createdAt.toISOString(),
      flagName: s.challengeFlag.name,
      flagLabel: s.challengeFlag.label,
    }));
  }

  async unlockHint(hintId: string, user: AuthUser): Promise<HintUnlockResult> {
    const hint = await this.prisma.hint.findUnique({
      where: { id: hintId },
      include: { challenge: true },
    });
    if (!hint || hint.challenge.state !== 'PUBLISHED')
      throw AppException.notFound('Hint not found');
    const membership = await this.memberships.find(user.id);
    if (!membership) throw AppException.forbidden('You must be in a team');
    await this.ctf.assertRunning();
    try {
      await this.prisma.hintUnlock.create({
        data: { hintId, teamId: membership.teamId, userId: user.id },
      });
      if (hint.cost > 0) await this.scoring.invalidate();
      return { id: hint.id, content: hint.content, cost: hint.cost, alreadyUnlocked: false };
    } catch (err) {
      if (isUniqueViolation(err))
        return { id: hint.id, content: hint.content, cost: hint.cost, alreadyUnlocked: true };
      throw err;
    }
  }

  /**
   * Flag submission (§12.3). Every attempt is stored (as an HMAC). The value is matched against the
   * team's missing flags first, then the ones it already holds. A correct one inserts a Solve
   * (unique per flag and team) inside a SERIALIZABLE transaction, so N parallel correct
   * submissions yield exactly one solve; the transaction that adds the last missing flag also
   * records the ChallengeCompletion. Admins can test flags but never score.
   */
  async submit(
    challengeId: string,
    rawFlag: string,
    user: AuthUser,
    ip?: string,
  ): Promise<SubmitResult> {
    const ch = await this.prisma.challenge.findFirst({
      where: { id: challengeId, state: 'PUBLISHED' },
      include: { flags: { orderBy: FLAG_ORDER } },
    });
    if (!ch) throw AppException.notFound('Challenge not found');
    const membership = await this.memberships.find(user.id);

    if (user.role === 'ADMIN') {
      const hit = this.flags.firstMatch(ch, ch.flags, rawFlag, membership?.teamId ?? '');
      return {
        correct: !!hit,
        alreadySolved: false,
        ...(hit ? { flagName: hit.name, flagLabel: hit.label } : {}),
      };
    }
    if (!membership) throw AppException.forbidden('You must be in a team');
    if (ch.authorId === user.id)
      throw AppException.forbidden('You cannot submit flags for your own challenge');
    await this.ctf.assertRunning();

    const teamId = membership.teamId;
    const held = new Set(
      (
        await this.prisma.solve.findMany({
          where: { challengeId, teamId },
          select: { challengeFlagId: true },
        })
      ).map((s) => s.challengeFlagId),
    );
    const candidates = [
      ...ch.flags.filter((f) => !held.has(f.id)),
      ...ch.flags.filter((f) => held.has(f.id)),
    ];
    const flag = this.flags.firstMatch(ch, candidates, rawFlag, teamId);
    const valueHash = this.flags.submissionHash(rawFlag);
    const named = flag ? { flagName: flag.name, flagLabel: flag.label } : {};

    let result: SubmitResult;
    // Filled inside the transaction (last attempt wins on retry) for the live events below.
    let solvedBy = null as { username: string; xp: number; xpGained: number } | null;
    let alertId = null as string | null;
    try {
      result = await serializable(this.prisma, async (tx) => {
        solvedBy = null;
        alertId = null;
        const submission = await tx.submission.create({
          data: {
            challengeId,
            challengeFlagId: flag?.id ?? null,
            teamId,
            userId: user.id,
            valueHash,
            correct: !!flag,
            ip: ip?.slice(0, 64),
          },
        });
        if (!flag) {
          alertId = await this.detectFlagSharing(tx, ch, rawFlag, teamId, submission.id);
          return { correct: false, alreadySolved: false };
        }
        const existing = await tx.solve.findUnique({
          where: { challengeFlagId_teamId: { challengeFlagId: flag.id, teamId } },
        });
        if (existing) return { correct: true, alreadySolved: true, ...named };
        const previous = await tx.solve.count({
          where: { challengeFlagId: flag.id, user: { role: { not: 'ADMIN' } } },
        });
        const firstBlood = previous === 0;
        try {
          await tx.solve.create({
            data: { challengeId, challengeFlagId: flag.id, teamId, userId: user.id, firstBlood },
          });
        } catch (err) {
          if (isUniqueViolation(err)) throw new AlreadySolved();
          throw err;
        }
        const points = challengeValue(flag, previous + 1);
        const xp = solveXp(points) + (firstBlood ? FIRST_BLOOD_XP : 0);
        await tx.xpEvent.createMany({
          data: [
            { userId: user.id, amount: solveXp(points), reason: 'SOLVE', refId: challengeId },
            ...(firstBlood
              ? [
                  {
                    userId: user.id,
                    amount: FIRST_BLOOD_XP,
                    reason: 'FIRST_BLOOD',
                    refId: challengeId,
                  },
                ]
              : []),
          ],
        });
        // Completion: the team now holds every flag (this read conflicts with a parallel solve
        // of another flag by the same team, so one of the two retries and sees both).
        const holds = await tx.solve.count({ where: { challengeId, teamId } });
        let challengeCompleted = false;
        let completionFirstBlood = false;
        if (holds >= ch.flags.length) {
          const done = await tx.challengeCompletion.count({ where: { challengeId } });
          completionFirstBlood = done === 0;
          await tx.challengeCompletion.create({
            data: { challengeId, teamId, userId: user.id, firstBlood: completionFirstBlood },
          });
          challengeCompleted = true;
        }
        const after = await tx.user.update({
          where: { id: user.id },
          data: { xp: { increment: xp } },
          select: { username: true, xp: true },
        });
        solvedBy = { username: after.username, xp: after.xp, xpGained: xp };
        return {
          correct: true,
          alreadySolved: false,
          ...named,
          points,
          firstBlood,
          challengeCompleted,
          completionFirstBlood,
        };
      });
    } catch (err) {
      if (err instanceof AlreadySolved || isUniqueViolation(err))
        return { correct: true, alreadySolved: true, ...named };
      throw err;
    }

    if (alertId) await this.emitFlagShare(alertId);
    if (result.correct && !result.alreadySolved && solvedBy) {
      await this.emitSolve(ch, teamId, user.id, solvedBy, result);
    }
    if (result.correct && !result.alreadySolved) {
      await this.scoring.invalidate();
      const others = await this.prisma.teamMember.findMany({
        where: { teamId, userId: { not: user.id } },
        select: { userId: true },
      });
      await this.notifications.notifyMany(
        others.map((m) => m.userId),
        'SOLVE',
        {
          challengeId,
          title: ch.flags.length > 1 ? `${ch.title} · ${flag!.label}` : ch.title,
          userId: user.id,
          points: result.points ?? 0,
        },
      );
      if (result.firstBlood) {
        await this.notifications.notify(user.id, 'FIRST_BLOOD', { challengeId, title: ch.title });
      }
      await this.achievements.evaluate(user.id, {
        kind: 'solve',
        challengeId,
        flagName: flag!.name,
      });
    }
    return result;
  }

  /**
   * DYNAMIC flags only (§12.2): a wrong value shaped like one of this challenge's dynamic flags is
   * compared with that flag for every team that ever had an instance of it. A match records a
   * FlagShareAlert; the submitter still just sees "incorrect".
   */
  private async detectFlagSharing(
    tx: Prisma.TransactionClient,
    ch: { id: string; slug: string; flagPrefix: string; flags: readonly ChallengeFlag[] },
    value: string,
    teamId: string,
    submissionId: string,
  ): Promise<string | null> {
    const flag = ch.flags.find(
      (f) => f.type === 'DYNAMIC' && this.flags.looksLikeDynamicFlag(ch, f.name, value),
    );
    if (!flag) return null;
    const candidates = await tx.instance.findMany({
      where: { challengeId: ch.id, teamId: { not: teamId } },
      distinct: ['teamId'],
      select: { teamId: true },
    });
    const owner = this.flags.ownerOfDynamicFlag(
      ch,
      flag.name,
      value,
      candidates.map((c) => c.teamId),
    );
    if (!owner) return null;
    await tx.submission.update({
      where: { id: submissionId },
      data: { challengeFlagId: flag.id },
    });
    const alert = await tx.flagShareAlert.create({
      data: {
        challengeId: ch.id,
        challengeFlagId: flag.id,
        submissionId,
        ownerTeamId: owner,
        submitterTeamId: teamId,
      },
    });
    return alert.id;
  }

  private async emitFlagShare(alertId: string): Promise<void> {
    const alert = await this.prisma.flagShareAlert.findUnique({
      where: { id: alertId },
      include: FLAG_SHARE_ALERT_INCLUDE,
    });
    if (alert) this.realtime.toAdmins('admin:flag-share', toFlagShareAlertView(alert));
  }

  /**
   * Live events for a new solve (§11): `team:solve` to the team, `xp:gained` to the solver and,
   * unless the scoreboard is frozen, `solve:new` to scoreboard subscribers.
   */
  private async emitSolve(
    ch: { id: string; title: string },
    teamId: string,
    userId: string,
    solvedBy: { username: string; xp: number; xpGained: number },
    result: SubmitResult,
  ): Promise<void> {
    const points = result.points ?? 0;
    this.realtime.toTeam(teamId, 'team:solve', {
      challengeId: ch.id,
      username: solvedBy.username,
      points,
      ...(result.flagName ? { flagName: result.flagName } : {}),
    });
    const level = levelForXp(solvedBy.xp);
    this.realtime.toUser(userId, 'xp:gained', {
      amount: solvedBy.xpGained,
      reason: result.firstBlood ? 'FIRST_BLOOD' : 'SOLVE',
      xp: solvedBy.xp,
      level,
      levelUp: level > levelForXp(solvedBy.xp - solvedBy.xpGained),
    });
    if ((await this.ctf.status()).frozen) return;
    const team = await this.prisma.team.findUnique({
      where: { id: teamId },
      select: { name: true },
    });
    this.realtime.toScoreboard('solve:new', {
      challengeId: ch.id,
      challengeTitle: ch.title,
      teamName: team?.name ?? '',
      username: solvedBy.username,
      firstBlood: result.firstBlood ?? false,
      at: new Date().toISOString(),
      ...(result.flagName ? { flagName: result.flagName, flagLabel: result.flagLabel } : {}),
      challengeCompleted: result.challengeCompleted ?? false,
    });
  }
}
