import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import {
  type LoginDto,
  type PasswordChangeDto,
  type RegisterDto,
  levelForXp,
  AUTH,
  type MeResponse,
  type MeUser,
  type SessionView,
} from '@flaghub/shared';
import type { User } from '@prisma/client';
import type Redis from 'ioredis';
import { AuditService } from '../audit/audit.service';
import { AppException } from '../common/errors/app.exception';
import { PrismaService } from '../prisma/prisma.service';
import { isUniqueViolation } from '../prisma/transactions';
import { REDIS } from '../redis/redis.module';
import type { RequestMeta } from './auth.types';
import { LockoutService } from './lockout.service';
import { PasswordService } from './password.service';
import { RefreshTokenService, type IssuedRefresh } from './refresh-token.service';
import { SessionVersionService } from './session-version.service';
import { TokenService } from './token.service';
import { toMeUser } from './user.mapper';

export interface SessionResult {
  accessToken: string;
  user: MeUser;
  refresh: IssuedRefresh;
}

export type LoginResult =
  ({ mfaRequired: false } & SessionResult) | { mfaRequired: true; mfaToken: string };

const INVALID = 'Invalid credentials';

@Injectable()
export class AuthService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly passwords: PasswordService,
    private readonly tokens: TokenService,
    private readonly refreshTokens: RefreshTokenService,
    private readonly sessionVersions: SessionVersionService,
    private readonly lockout: LockoutService,
    private readonly audit: AuditService,
    @Inject(REDIS) private readonly redis: Redis,
  ) {}

  async register(dto: RegisterDto, meta: RequestMeta): Promise<MeUser> {
    const config = await this.prisma.ctfConfig.findUnique({ where: { id: 1 } });
    if (config && !config.registrationOpen) throw AppException.forbidden('Registration is closed');
    const passwordHash = await this.passwords.hash(dto.password);
    try {
      const user = await this.prisma.user.create({
        data: {
          email: dto.email,
          username: dto.username,
          passwordHash,
          acceptedTermsAt: new Date(),
        },
      });
      await this.audit.log({
        actorId: user.id,
        action: 'REGISTER',
        targetType: 'User',
        targetId: user.id,
        ip: meta.ip,
      });
      return toMeUser(user);
    } catch (err) {
      if (isUniqueViolation(err)) {
        const field = isUniqueViolation(err, 'email') ? 'email' : 'username';
        throw AppException.conflict(`This ${field} is already taken`, [
          { path: [field], message: `This ${field} is already taken` },
        ]);
      }
      throw err;
    }
  }

  async login(dto: LoginDto, meta: RequestMeta): Promise<LoginResult> {
    const ip = meta.ip ?? 'unknown';
    if (await this.lockout.isLocked(dto.login, ip)) {
      throw new AppException(
        HttpStatus.TOO_MANY_REQUESTS,
        'RATE_LIMITED',
        'Too many failed attempts, try again later',
      );
    }
    const user = await this.prisma.user.findFirst({
      where: { OR: [{ email: dto.login }, { username: dto.login }] },
    });
    const ok = user
      ? await this.passwords.verify(user.passwordHash, dto.password)
      : await this.passwords.verifyDummy(dto.password);
    if (!user || !ok) {
      await this.lockout.fail(dto.login, ip);
      await this.audit.log({
        actorId: user?.id ?? null,
        action: 'LOGIN_FAIL',
        meta: { login: dto.login.slice(0, 254) },
        ip,
      });
      throw AppException.unauthorized(INVALID);
    }
    if (user.bannedAt) throw AppException.unauthorized('Account is banned', 'BANNED');
    await this.lockout.reset(dto.login, ip);

    if (user.totpEnabled) {
      const { token, jti } = await this.tokens.signMfa(user.id);
      // Sentinel 1 = issued, no attempts yet (a missing key INCRs to 1 and is rejected).
      await this.redis.set(`mfa:attempts:${jti}`, '1', 'EX', AUTH.mfaTokenTtlSec);
      return { mfaRequired: true, mfaToken: token };
    }
    return { mfaRequired: false, ...(await this.createSession(user, meta)) };
  }

  /** Issues a new refresh family + access token (after password or MFA verification). */
  async createSession(user: User, meta: RequestMeta): Promise<SessionResult> {
    const refresh = await this.refreshTokens.issue(user.id, meta);
    const accessToken = await this.accessTokenFor(user);
    await this.prisma.user.update({ where: { id: user.id }, data: { lastSeenAt: new Date() } });
    await this.audit.log({ actorId: user.id, action: 'LOGIN_SUCCESS', ip: meta.ip });
    return { accessToken, user: toMeUser(user), refresh };
  }

  async accessTokenFor(user: Pick<User, 'id' | 'role' | 'sessionVersion'>): Promise<string> {
    const membership = await this.prisma.teamMember.findUnique({
      where: { userId: user.id },
      select: { teamId: true },
    });
    return this.tokens.signAccess({
      sub: user.id,
      role: user.role,
      tid: membership?.teamId ?? null,
      sv: user.sessionVersion,
    });
  }

  async refresh(
    token: string | undefined,
    meta: RequestMeta,
  ): Promise<{ accessToken: string; refresh: IssuedRefresh }> {
    const result = await this.refreshTokens.rotate(token ?? '', meta);
    if (!result.ok) {
      if (result.reason === 'reused') {
        await this.audit.log({
          actorId: result.userId,
          action: 'REFRESH_TOKEN_REUSE',
          targetType: 'RefreshTokenFamily',
          targetId: result.familyId,
          ip: meta.ip,
        });
      }
      throw AppException.unauthorized('Invalid refresh token');
    }
    const user = await this.prisma.user.findUnique({ where: { id: result.userId } });
    if (!user || user.bannedAt) {
      await this.refreshTokens.revokeFamily(result.issued.familyId);
      throw AppException.unauthorized(
        user ? 'Account is banned' : 'Invalid refresh token',
        user ? 'BANNED' : 'UNAUTHORIZED',
      );
    }
    return { accessToken: await this.accessTokenFor(user), refresh: result.issued };
  }

  logout(token: string | undefined): Promise<void> {
    return this.refreshTokens.revoke(token ?? '');
  }

  async me(userId: string): Promise<MeResponse> {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      include: { membership: { include: { team: true } } },
    });
    if (!user) throw AppException.unauthorized();
    const team = user.membership
      ? {
          id: user.membership.team.id,
          name: user.membership.team.name,
          slug: user.membership.team.slug,
          role: user.membership.role,
        }
      : null;
    return {
      user: toMeUser(user),
      team,
      xp: user.xp,
      level: levelForXp(user.xp),
      totpEnabled: user.totpEnabled,
    };
  }

  async changePassword(
    userId: string,
    dto: PasswordChangeDto,
    currentRefresh: string | undefined,
    meta: RequestMeta,
  ): Promise<void> {
    const user = await this.prisma.user.findUnique({ where: { id: userId } });
    if (!user) throw AppException.unauthorized();
    if (!(await this.passwords.verify(user.passwordHash, dto.currentPassword))) {
      throw AppException.badRequest('Current password is incorrect', [
        { path: ['currentPassword'], message: 'Current password is incorrect' },
      ]);
    }
    const passwordHash = await this.passwords.hash(dto.newPassword);
    await this.prisma.user.update({ where: { id: userId }, data: { passwordHash } });
    await this.sessionVersions.bump(userId, 'password');
    const current = await this.refreshTokens.findActive(currentRefresh ?? '');
    await this.refreshTokens.revokeAllForUser(
      userId,
      current?.userId === userId ? current.familyId : undefined,
    );
    await this.audit.log({
      actorId: userId,
      action: 'PASSWORD_CHANGE',
      targetType: 'User',
      targetId: userId,
      ip: meta.ip,
    });
  }

  async sessions(userId: string, currentRefresh: string | undefined): Promise<SessionView[]> {
    const current = await this.refreshTokens.findActive(currentRefresh ?? '');
    const rows = await this.refreshTokens.listActive(userId);
    const seen = new Set<string>();
    return rows
      .filter((r) => (seen.has(r.familyId) ? false : (seen.add(r.familyId), true)))
      .map((r) => ({
        id: r.id,
        userAgent: r.userAgent,
        ip: r.ip,
        createdAt: r.createdAt.toISOString(),
        current: current?.familyId === r.familyId,
      }));
  }

  async revokeSession(userId: string, sessionId: string): Promise<void> {
    const row = await this.prisma.refreshToken.findFirst({ where: { id: sessionId, userId } });
    if (!row) throw AppException.notFound('Session not found');
    await this.refreshTokens.revokeFamily(row.familyId);
  }
}
