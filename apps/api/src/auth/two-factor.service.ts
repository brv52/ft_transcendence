import { Inject, Injectable } from '@nestjs/common';
import { AUTH, type RecoveryCodesView, type TwoFaSetupView } from '@flaghub/shared';
import type { User } from '@prisma/client';
import type Redis from 'ioredis';
import * as QRCode from 'qrcode';
import { AchievementsService } from '../achievements/achievements.service';
import { AuditService } from '../audit/audit.service';
import { AppException } from '../common/errors/app.exception';
import { APP_CONFIG } from '../config/config.module';
import type { AppConfig } from '../config/config.schema';
import { PrismaService } from '../prisma/prisma.service';
import { REDIS } from '../redis/redis.module';
import { SECRET_CIPHER, type SecretCipher } from '../secrets/secrets.types';
import { AuthService, type SessionResult } from './auth.service';
import type { RequestMeta } from './auth.types';
import { PasswordService } from './password.service';
import { RefreshTokenService } from './refresh-token.service';
import { SessionVersionService } from './session-version.service';
import { TokenError, TokenService } from './token.service';
import { generateRecoveryCodes, generateTotpSecret, matchTotp, totp } from './totp';

/** Atomically accepts a time-step only if it is newer than the last accepted one. */
const ACCEPT_STEP_LUA = `
local last = tonumber(redis.call('GET', KEYS[1]) or '-1')
local step = tonumber(ARGV[1])
if step <= last then return 0 end
redis.call('SET', KEYS[1], ARGV[1], 'EX', ARGV[2])
return 1`;

const invalidCode = () =>
  AppException.badRequest('Invalid code', [
    { path: ['code'], message: 'Invalid or already used code' },
  ]);

@Injectable()
export class TwoFactorService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly passwords: PasswordService,
    private readonly tokens: TokenService,
    private readonly auth: AuthService,
    private readonly refreshTokens: RefreshTokenService,
    private readonly sessionVersions: SessionVersionService,
    private readonly audit: AuditService,
    @Inject(SECRET_CIPHER) private readonly cipher: SecretCipher,
    @Inject(REDIS) private readonly redis: Redis,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    private readonly achievements: AchievementsService,
  ) {}

  private async user(userId: string): Promise<User> {
    const u = await this.prisma.user.findUnique({ where: { id: userId } });
    if (!u) throw AppException.unauthorized();
    return u;
  }

  /** Verifies a TOTP code against the stored ciphertext with replay protection. */
  private async checkCode(
    user: Pick<User, 'id'>,
    secretEnc: string | null,
    code: string,
  ): Promise<boolean> {
    if (!secretEnc) return false;
    const secret = await this.cipher.decrypt(secretEnc);
    const step = matchTotp(code, secret);
    if (step === null) return false;
    const accepted = await this.redis.eval(
      ACCEPT_STEP_LUA,
      1,
      `totp:last:${user.id}`,
      String(step),
      '180',
    );
    return accepted === 1;
  }

  private async replaceRecoveryCodes(userId: string): Promise<string[]> {
    const codes = generateRecoveryCodes(AUTH.recoveryCodeCount);
    const hashes = await Promise.all(codes.map((c) => this.passwords.hash(c)));
    await this.prisma.$transaction([
      this.prisma.recoveryCode.deleteMany({ where: { userId } }),
      this.prisma.recoveryCode.createMany({
        data: hashes.map((codeHash) => ({ userId, codeHash })),
      }),
    ]);
    return codes;
  }

  /** Invalidate access tokens and other sessions after a 2FA change (§14.3). */
  private async rotateSessions(userId: string, currentRefresh?: string): Promise<void> {
    await this.sessionVersions.bump(userId, 'security');
    const current = await this.refreshTokens.findActive(currentRefresh ?? '');
    await this.refreshTokens.revokeAllForUser(
      userId,
      current?.userId === userId ? current.familyId : undefined,
    );
  }

  async setup(userId: string): Promise<TwoFaSetupView> {
    const u = await this.user(userId);
    if (u.totpEnabled) throw AppException.conflict('Two-factor authentication is already enabled');
    const secret = generateTotpSecret();
    const otpauthUrl = totp.keyuri(u.username, this.config.CTF_NAME, secret);
    const qrDataUrl = await QRCode.toDataURL(otpauthUrl, {
      errorCorrectionLevel: 'M',
      margin: 1,
      width: 240,
    });
    await this.prisma.user.update({
      where: { id: userId },
      data: { totpPendingEnc: await this.cipher.encrypt(secret) },
    });
    return { otpauthUrl, qrDataUrl, secret };
  }

  async enable(
    userId: string,
    code: string,
    currentRefresh: string | undefined,
    meta: RequestMeta,
  ): Promise<RecoveryCodesView> {
    const u = await this.user(userId);
    if (u.totpEnabled) throw AppException.conflict('Two-factor authentication is already enabled');
    if (!u.totpPendingEnc) throw AppException.badRequest('Start the setup first');
    if (!(await this.checkCode(u, u.totpPendingEnc, code))) throw invalidCode();
    await this.prisma.user.update({
      where: { id: userId },
      data: { totpSecretEnc: u.totpPendingEnc, totpPendingEnc: null, totpEnabled: true },
    });
    const recoveryCodes = await this.replaceRecoveryCodes(userId);
    await this.rotateSessions(userId, currentRefresh);
    await this.audit.log({
      actorId: userId,
      action: 'TOTP_ENABLE',
      targetType: 'User',
      targetId: userId,
      ip: meta.ip,
    });
    await this.achievements.evaluate(userId, { kind: 'twofa_enable' });
    return { recoveryCodes };
  }

  async disable(
    userId: string,
    password: string,
    code: string,
    currentRefresh: string | undefined,
    meta: RequestMeta,
  ) {
    const u = await this.user(userId);
    if (!u.totpEnabled) throw AppException.conflict('Two-factor authentication is not enabled');
    if (!(await this.passwords.verify(u.passwordHash, password))) {
      throw AppException.badRequest('Invalid password', [
        { path: ['password'], message: 'Invalid password' },
      ]);
    }
    if (!(await this.checkCode(u, u.totpSecretEnc, code))) throw invalidCode();
    await this.prisma.$transaction([
      this.prisma.user.update({
        where: { id: userId },
        data: { totpEnabled: false, totpSecretEnc: null, totpPendingEnc: null },
      }),
      this.prisma.recoveryCode.deleteMany({ where: { userId } }),
    ]);
    await this.rotateSessions(userId, currentRefresh);
    await this.audit.log({
      actorId: userId,
      action: 'TOTP_DISABLE',
      targetType: 'User',
      targetId: userId,
      ip: meta.ip,
    });
  }

  async regenerateRecoveryCodes(
    userId: string,
    code: string,
    meta: RequestMeta,
  ): Promise<RecoveryCodesView> {
    const u = await this.user(userId);
    if (!u.totpEnabled) throw AppException.conflict('Two-factor authentication is not enabled');
    if (!(await this.checkCode(u, u.totpSecretEnc, code))) throw invalidCode();
    const recoveryCodes = await this.replaceRecoveryCodes(userId);
    await this.audit.log({
      actorId: userId,
      action: 'TOTP_RECOVERY_REGENERATE',
      targetType: 'User',
      targetId: userId,
      ip: meta.ip,
    });
    return { recoveryCodes };
  }

  /** Admin action: clears a user's 2FA (audited by the caller with the admin as actor). */
  async reset(userId: string): Promise<void> {
    await this.prisma.$transaction([
      this.prisma.user.update({
        where: { id: userId },
        data: { totpEnabled: false, totpSecretEnc: null, totpPendingEnc: null },
      }),
      this.prisma.recoveryCode.deleteMany({ where: { userId } }),
    ]);
    await this.sessionVersions.bump(userId, 'security');
    await this.refreshTokens.revokeAllForUser(userId);
  }

  /** Second login step: TOTP or a single-use recovery code; max 5 attempts per mfaToken. */
  async verifyLogin(
    dto: { mfaToken: string; code?: string; recoveryCode?: string },
    meta: RequestMeta,
  ): Promise<SessionResult> {
    let claims;
    try {
      claims = await this.tokens.verifyMfa(dto.mfaToken);
    } catch (err) {
      throw AppException.unauthorized(
        err instanceof TokenError && err.reason === 'expired'
          ? 'MFA step expired, log in again'
          : 'Invalid MFA token',
      );
    }
    const attemptsKey = `mfa:attempts:${claims.jti}`;
    const attempts = await this.redis.incr(attemptsKey);
    if (attempts === 1) {
      // Key did not exist: the token was already used or its attempt budget is gone.
      await this.redis.del(attemptsKey);
      throw AppException.unauthorized('MFA step expired, log in again');
    }
    if (attempts - 1 > AUTH.mfaMaxAttempts) {
      await this.redis.del(attemptsKey);
      throw AppException.unauthorized('Too many attempts, log in again');
    }

    const u = await this.prisma.user.findUnique({ where: { id: claims.sub } });
    if (!u || !u.totpEnabled) throw AppException.unauthorized('Invalid MFA token');
    if (u.bannedAt) throw AppException.unauthorized('Account is banned', 'BANNED');

    const ok = dto.code
      ? await this.checkCode(u, u.totpSecretEnc, dto.code)
      : dto.recoveryCode
        ? await this.consumeRecoveryCode(u.id, dto.recoveryCode)
        : false;
    if (!ok) {
      await this.audit.log({ actorId: u.id, action: 'MFA_FAIL', ip: meta.ip });
      throw invalidCode();
    }
    await this.redis.del(attemptsKey); // single use
    if (dto.recoveryCode) {
      await this.audit.log({ actorId: u.id, action: 'MFA_RECOVERY_CODE_USED', ip: meta.ip });
    }
    return this.auth.createSession(u, meta);
  }

  private async consumeRecoveryCode(userId: string, code: string): Promise<boolean> {
    const rows = await this.prisma.recoveryCode.findMany({ where: { userId, usedAt: null } });
    for (const row of rows) {
      if (await this.passwords.verify(row.codeHash, code)) {
        const { count } = await this.prisma.recoveryCode.updateMany({
          where: { id: row.id, usedAt: null },
          data: { usedAt: new Date() },
        });
        return count === 1;
      }
    }
    return false;
  }
}
