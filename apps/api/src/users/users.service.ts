import { randomBytes } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import {
  type AchievementTier,
  type LeaderboardUser,
  levelProgress,
  type Paginated,
  type ProfileUpdateDto,
  type UserListQuery,
  type UserProfile,
} from '@flaghub/shared';
import type { Prisma } from '@prisma/client';
import { AuditService } from '../audit/audit.service';
import type { RequestMeta } from '../auth/auth.types';
import { PasswordService } from '../auth/password.service';
import { RefreshTokenService } from '../auth/refresh-token.service';
import { SessionVersionService } from '../auth/session-version.service';
import { fileUrl, toMeUser } from '../auth/user.mapper';
import { AppException } from '../common/errors/app.exception';
import { pageArgs, paginated } from '../common/http/pagination';
import { PrismaService } from '../prisma/prisma.service';
import { isUniqueViolation, serializable } from '../prisma/transactions';
import { teamSummary, TeamsService } from '../teams/teams.service';

const VISIBLE_STATES = { in: ['PUBLISHED', 'ARCHIVED'] } as Prisma.EnumChallengeStateFilter;

@Injectable()
export class UsersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly passwords: PasswordService,
    private readonly sessionVersions: SessionVersionService,
    private readonly refreshTokens: RefreshTokenService,
    private readonly teams: TeamsService,
    private readonly audit: AuditService,
  ) {}

  /** Public directory: banned accounts are hidden. */
  async list(q: UserListQuery): Promise<Paginated<LeaderboardUser>> {
    const where: Prisma.UserWhereInput = {
      bannedAt: null,
      ...(q.q ? { username: { contains: q.q, mode: 'insensitive' } } : {}),
    };
    const [rows, total] = await Promise.all([
      this.prisma.user.findMany({
        where,
        orderBy: [{ xp: 'desc' }, { username: 'asc' }],
        ...pageArgs(q),
        include: { membership: { include: { team: true } } },
      }),
      this.prisma.user.count({ where }),
    ]);
    return paginated(
      rows.map((u) => ({
        id: u.id,
        username: u.username,
        avatarUrl: fileUrl(u.avatarFileId),
        team: u.membership ? teamSummary(u.membership.team) : null,
        xp: u.xp,
        level: levelProgress(u.xp).level,
      })),
      total,
      q,
    );
  }

  async profile(username: string): Promise<UserProfile> {
    const u = await this.prisma.user.findUnique({
      where: { username },
      include: {
        membership: { include: { team: true } },
        solves: {
          where: { challenge: { state: VISIBLE_STATES } },
          include: { challenge: { include: { category: true } } },
          orderBy: { createdAt: 'desc' },
        },
        achievements: { include: { achievement: true }, orderBy: { unlockedAt: 'desc' } },
      },
    });
    if (!u || u.bannedAt) throw AppException.notFound('User not found');
    return {
      id: u.id,
      username: u.username,
      bio: u.bio,
      country: u.country,
      role: u.role,
      avatarUrl: fileUrl(u.avatarFileId),
      createdAt: u.createdAt.toISOString(),
      ...levelProgress(u.xp),
      team: u.membership ? { ...teamSummary(u.membership.team), role: u.membership.role } : null,
      solves: u.solves.map((s) => ({
        challenge: {
          id: s.challenge.id,
          slug: s.challenge.slug,
          title: s.challenge.title,
          category: s.challenge.category.slug,
        },
        firstBlood: s.firstBlood,
        createdAt: s.createdAt.toISOString(),
      })),
      achievements: u.achievements.map((a) => ({
        code: a.achievement.code,
        name: a.achievement.name,
        description: a.achievement.description,
        icon: a.achievement.icon,
        tier: a.achievement.tier as AchievementTier,
        xpReward: a.achievement.xpReward,
        unlockedAt: a.unlockedAt.toISOString(),
      })),
    };
  }

  async updateMe(userId: string, dto: ProfileUpdateDto) {
    try {
      const u = await this.prisma.user.update({ where: { id: userId }, data: dto });
      return toMeUser(u);
    } catch (err) {
      if (isUniqueViolation(err, 'username')) {
        throw AppException.conflict('This username is already taken', [
          { path: ['username'], message: 'This username is already taken' },
        ]);
      }
      throw err;
    }
  }

  /**
   * Account deletion (GDPR): anonymizes the user instead of deleting rows so team solves and the
   * scoreboard stay consistent. Leaves the team (captaincy passes on), kills every session.
   */
  async deleteMe(userId: string, password: string, meta: RequestMeta): Promise<void> {
    const u = await this.prisma.user.findUnique({ where: { id: userId } });
    if (!u) throw AppException.unauthorized();
    if (!(await this.passwords.verify(u.passwordHash, password))) {
      throw AppException.badRequest('Invalid password', [
        { path: ['password'], message: 'Invalid password' },
      ]);
    }
    const tag = randomBytes(4).toString('hex');
    const outcome = await serializable(this.prisma, async (tx) => {
      const detached = await this.teams.detachTx(tx, userId);
      await tx.recoveryCode.deleteMany({ where: { userId } });
      await tx.teamInvite.updateMany({
        where: { invitedUserId: userId, status: 'PENDING' },
        data: { status: 'DECLINED' },
      });
      await tx.notification.deleteMany({ where: { userId } });
      await tx.user.update({
        where: { id: userId },
        data: {
          username: `deleted-${tag}`,
          email: `deleted-${userId}@deleted.invalid`,
          // Random, never-matching hash: the account can no longer log in.
          passwordHash: `!deleted!${randomBytes(16).toString('hex')}`,
          bio: null,
          country: null,
          avatarFileId: null,
          totpEnabled: false,
          totpSecretEnc: null,
          totpPendingEnc: null,
          lastSeenAt: null,
        },
      });
      return detached;
    });
    // Teammates only ever see the anonymized name.
    await this.teams.afterDetach(
      { id: userId, username: `deleted-${tag}`, avatarFileId: null },
      outcome,
      'left',
    );
    await this.sessionVersions.bump(userId, 'deleted');
    await this.refreshTokens.revokeAllForUser(userId);
    await this.audit.log({
      actorId: userId,
      action: 'USER_DELETE_SELF',
      targetType: 'User',
      targetId: userId,
      ip: meta.ip,
    });
  }
}
