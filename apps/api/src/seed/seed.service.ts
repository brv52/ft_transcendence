import { Inject, Injectable, Logger } from '@nestjs/common';
import {
  ACHIEVEMENTS,
  type AchievementDef,
  categoryMasterAchievement,
  challengeValue,
  FIRST_BLOOD_XP,
  solveXp,
} from '@flaghub/shared';
import { ChallengeImportService } from '../challenges/challenge-import.service';
import { FLAG_ORDER } from '../challenges/challenge-flags';
import { FlagService } from '../challenges/flag.service';
import { PasswordService } from '../auth/password.service';
import { APP_CONFIG } from '../config/config.module';
import type { AppConfig } from '../config/config.schema';
import { PrismaService } from '../prisma/prisma.service';
import { generateInviteCode } from '../teams/invite-code';
import { APP_SECRETS, type AppSecrets } from '../secrets/secrets.types';
import {
  DEFAULT_CATEGORIES,
  DEMO_AUTHOR,
  DEMO_PASSWORD,
  DEMO_SOLVES,
  DEMO_TEAMS,
} from './seed.data';

export interface SeedReport {
  categories: number;
  achievements: number;
  ctfConfigCreated: boolean;
  admin: 'created' | 'exists' | 'skipped-conflict';
  demo: 'created' | 'skipped-not-empty' | 'disabled';
  challenges: { created: number; skipped: number; errors: number };
  demoSolves: number;
}

/**
 * Idempotent bootstrap run before the API starts (§16): reference data is upserted on every run,
 * CtfConfig and the admin are created only when missing, demo data only into an empty database.
 */
@Injectable()
export class SeedService {
  private readonly logger = new Logger(SeedService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly passwords: PasswordService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    @Inject(APP_SECRETS) private readonly secrets: AppSecrets,
    private readonly importer: ChallengeImportService,
    private readonly flags: FlagService,
  ) {}

  async run(): Promise<SeedReport> {
    const categories = await this.upsertCategories();
    const achievements = await this.upsertAchievements();
    const ctfConfigCreated = await this.ensureCtfConfig();
    const admin = await this.ensureAdmin();
    const demo = this.config.SEED_DEMO_DATA ? await this.seedDemo() : 'disabled';
    // Boot import is create-only, so restarts never overwrite challenges edited in the UI.
    const imported = await this.importer.importAll(this.config.CHALLENGES_DIR, {
      mode: 'create-only',
    });
    for (const e of imported.errors) this.logger.warn(e, 'Challenge not imported');
    const demoSolves = demo === 'created' ? await this.seedDemoSolves() : 0;
    const report: SeedReport = {
      categories,
      achievements,
      ctfConfigCreated,
      admin,
      demo,
      challenges: {
        created: imported.created.length,
        skipped: imported.skipped.length,
        errors: imported.errors.length,
      },
      demoSolves,
    };
    this.logger.log(report, 'Seed complete');
    return report;
  }

  async upsertCategories(): Promise<number> {
    for (const c of DEFAULT_CATEGORIES) {
      await this.prisma.category.upsert({ where: { slug: c.slug }, create: { ...c }, update: {} });
    }
    return DEFAULT_CATEGORIES.length;
  }

  /** Static achievements plus CATEGORY_MASTER_<slug> for every existing category. */
  async upsertAchievements(): Promise<number> {
    const categories = await this.prisma.category.findMany({ select: { slug: true, name: true } });
    const defs: AchievementDef[] = [...ACHIEVEMENTS, ...categories.map(categoryMasterAchievement)];
    for (const { code, ...data } of defs) {
      await this.prisma.achievement.upsert({
        where: { code },
        create: { code, ...data },
        update: data,
      });
    }
    return defs.length;
  }

  async ensureCtfConfig(): Promise<boolean> {
    const existing = await this.prisma.ctfConfig.findUnique({ where: { id: 1 } });
    if (existing) return false;
    await this.prisma.ctfConfig.create({ data: { id: 1, name: this.config.CTF_NAME } });
    return true;
  }

  /** Creates the bootstrap ADMIN only if no admin exists; never touches an existing account. */
  async ensureAdmin(): Promise<SeedReport['admin']> {
    if (await this.prisma.user.count({ where: { role: 'ADMIN' } })) return 'exists';
    const { adminEmail, adminUsername, adminPassword } = this.secrets.bootstrap;
    const clash = await this.prisma.user.findFirst({
      where: { OR: [{ email: adminEmail }, { username: adminUsername }] },
    });
    if (clash) {
      this.logger.warn(
        { username: adminUsername },
        'Bootstrap admin skipped: username or email already taken',
      );
      return 'skipped-conflict';
    }
    await this.prisma.user.create({
      data: {
        email: adminEmail,
        username: adminUsername,
        passwordHash: await this.passwords.hash(adminPassword),
        role: 'ADMIN',
        acceptedTermsAt: new Date(),
      },
    });
    return 'created';
  }

  /** Demo users and teams, only when no non-admin user and no team exist yet. */
  async seedDemo(): Promise<SeedReport['demo']> {
    const [users, teams] = await Promise.all([
      this.prisma.user.count({ where: { role: { not: 'ADMIN' } } }),
      this.prisma.team.count(),
    ]);
    if (users > 0 || teams > 0) return 'skipped-not-empty';
    const passwordHash = await this.passwords.hash(DEMO_PASSWORD);
    const now = new Date();
    await this.prisma.$transaction(async (tx) => {
      await tx.user.create({
        data: { ...DEMO_AUTHOR, role: 'AUTHOR', passwordHash, acceptedTermsAt: now },
      });
      for (const team of DEMO_TEAMS) {
        const created = await tx.team.create({
          data: { name: team.name, slug: team.slug, inviteCode: generateInviteCode() },
        });
        for (const [i, username] of team.members.entries()) {
          const user = await tx.user.create({
            data: {
              username,
              email: `${username}@flaghub.local`,
              passwordHash,
              acceptedTermsAt: now,
            },
          });
          await tx.teamMember.create({
            data: { teamId: created.id, userId: user.id, role: i === 0 ? 'CAPTAIN' : 'MEMBER' },
          });
        }
      }
    });
    return 'created';
  }

  /**
   * Historical solves for the demo teams (scoreboard graph data). Entries whose challenge is not
   * published are skipped; first blood and XP follow the same rules as live submissions.
   */
  async seedDemoSolves(now = Date.now()): Promise<number> {
    const plan = [...DEMO_SOLVES].sort((a, b) => b.hoursAgo - a.hoursAgo);
    const solvesPerFlag = new Map<string, number>();
    const completed = new Set<string>();
    let count = 0;
    for (const entry of plan) {
      const [team, challenge] = await Promise.all([
        this.prisma.team.findUnique({
          where: { slug: entry.team },
          include: { members: { orderBy: [{ joinedAt: 'asc' }, { role: 'asc' }] } },
        }),
        this.prisma.challenge.findFirst({
          where: { slug: entry.challenge, state: 'PUBLISHED' },
          include: { flags: { orderBy: FLAG_ORDER } },
        }),
      ]);
      const member = team?.members[entry.member];
      if (!team || !challenge || !member || challenge.flags.length === 0) continue;
      const at = new Date(now - entry.hoursAgo * 3600_000);
      // An entry captures every flag of the challenge (in order) unless it names some.
      const flags = entry.flags
        ? challenge.flags.filter((f) => entry.flags!.includes(f.name))
        : challenge.flags;
      for (const flag of flags) {
        const nth = (solvesPerFlag.get(flag.id) ?? 0) + 1;
        solvesPerFlag.set(flag.id, nth);
        const points = challengeValue(flag, nth);
        const firstBlood = nth === 1;
        const xp = solveXp(points) + (firstBlood ? FIRST_BLOOD_XP : 0);
        await this.prisma.$transaction([
          this.prisma.submission.create({
            data: {
              challengeId: challenge.id,
              challengeFlagId: flag.id,
              teamId: team.id,
              userId: member.userId,
              valueHash: this.flags.submissionHash(
                `demo:${challenge.slug}:${flag.name}:${team.slug}`,
              ),
              correct: true,
              createdAt: at,
            },
          }),
          this.prisma.solve.create({
            data: {
              challengeId: challenge.id,
              challengeFlagId: flag.id,
              teamId: team.id,
              userId: member.userId,
              firstBlood,
              createdAt: at,
            },
          }),
          this.prisma.xpEvent.createMany({
            data: [
              {
                userId: member.userId,
                amount: solveXp(points),
                reason: 'SOLVE',
                refId: challenge.id,
                createdAt: at,
              },
              ...(firstBlood
                ? [
                    {
                      userId: member.userId,
                      amount: FIRST_BLOOD_XP,
                      reason: 'FIRST_BLOOD',
                      refId: challenge.id,
                      createdAt: at,
                    },
                  ]
                : []),
            ],
          }),
          this.prisma.user.update({
            where: { id: member.userId },
            data: { xp: { increment: xp } },
          }),
        ]);
      }
      const holds = await this.prisma.solve.count({
        where: { challengeId: challenge.id, teamId: team.id },
      });
      if (holds >= challenge.flags.length) {
        await this.prisma.challengeCompletion.create({
          data: {
            challengeId: challenge.id,
            teamId: team.id,
            userId: member.userId,
            firstBlood: !completed.has(challenge.id),
            completedAt: at,
          },
        });
        completed.add(challenge.id);
      }
      count += 1;
    }
    return count;
  }
}
