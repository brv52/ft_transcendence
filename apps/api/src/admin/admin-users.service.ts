import { Injectable } from '@nestjs/common';
import {
  type AdminUserCreateDto,
  type AdminUserListQuery,
  type AdminUserUpdateDto,
  levelForXp,
  type AdminUserView,
} from '@flaghub/shared';
import type { Prisma, Team, TeamMember, User } from '@prisma/client';
import { AuditService } from '../audit/audit.service';
import type { AuthUser } from '../auth/auth.types';
import { PasswordService } from '../auth/password.service';
import { RefreshTokenService } from '../auth/refresh-token.service';
import { SessionVersionService } from '../auth/session-version.service';
import { TwoFactorService } from '../auth/two-factor.service';
import { AppException } from '../common/errors/app.exception';
import { pageArgs, paginated } from '../common/http/pagination';
import { PrismaService } from '../prisma/prisma.service';
import { RealtimeService } from '../realtime/realtime.service';
import { isUniqueViolation, serializable } from '../prisma/transactions';
import { teamSummary, TeamsService } from '../teams/teams.service';

type UserWithTeam = User & { membership: (TeamMember & { team: Team }) | null };

/** Admin view of a user (§10.3 /admin/users); still never exposes hashes or secrets. */
export function toAdminUser(u: UserWithTeam): AdminUserView {
  return {
    id: u.id,
    email: u.email,
    username: u.username,
    role: u.role,
    xp: u.xp,
    level: levelForXp(u.xp),
    totpEnabled: u.totpEnabled,
    banned: u.bannedAt ? { at: u.bannedAt.toISOString(), reason: u.bannedReason } : null,
    team: u.membership ? { ...teamSummary(u.membership.team), role: u.membership.role } : null,
    lastSeenAt: u.lastSeenAt?.toISOString() ?? null,
    createdAt: u.createdAt.toISOString(),
  };
}

const withTeam = { membership: { include: { team: true } } } as const;

@Injectable()
export class AdminUsersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly passwords: PasswordService,
    private readonly sessionVersions: SessionVersionService,
    private readonly refreshTokens: RefreshTokenService,
    private readonly twoFactor: TwoFactorService,
    private readonly teams: TeamsService,
    private readonly audit: AuditService,
    private readonly realtime: RealtimeService,
  ) {}

  private conflict(err: unknown): never {
    for (const field of ['email', 'username'] as const) {
      if (isUniqueViolation(err, field)) {
        throw AppException.conflict(`This ${field} is already taken`, [
          { path: [field], message: `This ${field} is already taken` },
        ]);
      }
    }
    throw err;
  }

  private async get(id: string): Promise<UserWithTeam> {
    const u = await this.prisma.user.findUnique({ where: { id }, include: withTeam });
    if (!u) throw AppException.notFound('User not found');
    return u;
  }

  async list(q: AdminUserListQuery) {
    const where: Prisma.UserWhereInput = {
      ...(q.role ? { role: q.role } : {}),
      ...(q.banned === undefined ? {} : { bannedAt: q.banned ? { not: null } : null }),
      ...(q.q
        ? {
            OR: [
              { username: { contains: q.q, mode: 'insensitive' } },
              { email: { contains: q.q, mode: 'insensitive' } },
            ],
          }
        : {}),
    };
    const [rows, total] = await Promise.all([
      this.prisma.user.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        ...pageArgs(q),
        include: withTeam,
      }),
      this.prisma.user.count({ where }),
    ]);
    return paginated(rows.map(toAdminUser), total, q);
  }

  async create(dto: AdminUserCreateDto, actor: AuthUser) {
    const passwordHash = await this.passwords.hash(dto.password);
    try {
      const u = await this.prisma.user.create({
        data: {
          email: dto.email,
          username: dto.username,
          role: dto.role,
          passwordHash,
          acceptedTermsAt: new Date(),
        },
        include: withTeam,
      });
      await this.audit.log({
        actorId: actor.id,
        action: 'USER_CREATE',
        targetType: 'User',
        targetId: u.id,
        meta: { role: u.role },
      });
      return toAdminUser(u);
    } catch (err) {
      this.conflict(err);
    }
  }

  async update(id: string, dto: AdminUserUpdateDto, actor: AuthUser) {
    const before = await this.get(id);
    const self = id === actor.id;
    if (self && dto.role !== undefined && dto.role !== before.role) {
      throw AppException.badRequest('You cannot change your own role');
    }
    if (self && dto.banned) throw AppException.badRequest('You cannot ban yourself');

    const data: Prisma.UserUpdateInput = {};
    if (dto.email !== undefined) data.email = dto.email;
    if (dto.username !== undefined) data.username = dto.username;
    if (dto.role !== undefined) data.role = dto.role;
    const banning = dto.banned !== undefined && dto.banned !== null && !before.bannedAt;
    const unbanning = dto.banned === null && before.bannedAt !== null;
    if (dto.banned) {
      data.bannedReason = dto.banned.reason;
      if (!before.bannedAt) data.bannedAt = new Date();
    } else if (dto.banned === null) {
      data.bannedAt = null;
      data.bannedReason = null;
    }

    let after: UserWithTeam;
    try {
      after = await this.prisma.user.update({ where: { id }, data, include: withTeam });
    } catch (err) {
      this.conflict(err);
    }

    const roleChanged = after.role !== before.role;
    // Role is a token claim and bans must take effect immediately: invalidate access tokens.
    if (roleChanged || banning) await this.sessionVersions.bump(id, banning ? 'banned' : 'role');
    if (banning) await this.refreshTokens.revokeAllForUser(id);

    const base = { actorId: actor.id, targetType: 'User', targetId: id };
    if (roleChanged) {
      await this.audit.log({
        ...base,
        action: 'USER_ROLE_CHANGE',
        meta: { from: before.role, to: after.role },
      });
    }
    if (banning)
      await this.audit.log({ ...base, action: 'USER_BAN', meta: { reason: dto.banned!.reason } });
    if (unbanning) await this.audit.log({ ...base, action: 'USER_UNBAN' });
    const profileFields = (['email', 'username'] as const).filter((f) => dto[f] !== undefined);
    if (profileFields.length)
      await this.audit.log({ ...base, action: 'USER_UPDATE', meta: { fields: profileFields } });
    return toAdminUser(after);
  }

  /** Hard delete (cascades); the user's team keeps working (captaincy passes on). */
  async remove(id: string, actor: AuthUser): Promise<void> {
    if (id === actor.id) throw AppException.badRequest('You cannot delete your own account here');
    const u = await this.get(id);
    const outcome = await serializable(this.prisma, async (tx) => {
      const detached = await this.teams.detachTx(tx, id);
      await tx.user.delete({ where: { id } });
      return detached;
    });
    await this.teams.afterDetach(u, outcome, 'kicked');
    // The row is gone (no session version to bump): cut the sockets directly.
    this.realtime.revokeSessions(id, 'deleted');
    await this.audit.log({
      actorId: actor.id,
      action: 'USER_DELETE',
      targetType: 'User',
      targetId: id,
      meta: { username: u.username, email: u.email },
    });
  }

  async resetTwoFactor(id: string, actor: AuthUser): Promise<void> {
    const u = await this.get(id);
    if (!u.totpEnabled) throw AppException.conflict('Two-factor authentication is not enabled');
    await this.twoFactor.reset(id);
    await this.audit.log({
      actorId: actor.id,
      action: 'USER_2FA_RESET',
      targetType: 'User',
      targetId: id,
    });
  }
}
