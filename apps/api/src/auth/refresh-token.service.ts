import { Injectable } from '@nestjs/common';
import { AUTH } from '@flaghub/shared';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { PrismaService } from '../prisma/prisma.service';

export const hashToken = (token: string) => createHash('sha256').update(token).digest('hex');

export interface IssuedRefresh {
  token: string;
  id: string;
  familyId: string;
  expiresAt: Date;
}

export type RotateResult =
  | { ok: true; userId: string; issued: IssuedRefresh }
  | { ok: false; reason: 'invalid' | 'expired' }
  | { ok: false; reason: 'reused'; userId: string; familyId: string };

/**
 * Opaque refresh tokens (only their SHA-256 is stored), rotated on every use. Presenting an
 * already-rotated token is treated as theft: the whole rotation family is revoked.
 */
@Injectable()
export class RefreshTokenService {
  constructor(private readonly prisma: PrismaService) {}

  async issue(
    userId: string,
    meta: { userAgent?: string; ip?: string },
    familyId: string = randomUUID(),
  ): Promise<IssuedRefresh> {
    const token = randomBytes(32).toString('base64url');
    const expiresAt = new Date(Date.now() + AUTH.refreshTokenTtlSec * 1000);
    const row = await this.prisma.refreshToken.create({
      data: {
        userId,
        tokenHash: hashToken(token),
        familyId,
        userAgent: meta.userAgent?.slice(0, 512),
        ip: meta.ip?.slice(0, 64),
        expiresAt,
      },
    });
    return { token, id: row.id, familyId, expiresAt };
  }

  async rotate(token: string, meta: { userAgent?: string; ip?: string }): Promise<RotateResult> {
    if (!token) return { ok: false, reason: 'invalid' };
    const row = await this.prisma.refreshToken.findUnique({
      where: { tokenHash: hashToken(token) },
    });
    if (!row) return { ok: false, reason: 'invalid' };
    if (row.revokedAt) {
      await this.revokeFamily(row.familyId);
      return { ok: false, reason: 'reused', userId: row.userId, familyId: row.familyId };
    }
    if (row.expiresAt <= new Date()) return { ok: false, reason: 'expired' };
    // Conditional revoke: of two concurrent rotations only one wins; the loser is a reuse.
    const { count } = await this.prisma.refreshToken.updateMany({
      where: { id: row.id, revokedAt: null },
      data: { revokedAt: new Date() },
    });
    if (count === 0) {
      await this.revokeFamily(row.familyId);
      return { ok: false, reason: 'reused', userId: row.userId, familyId: row.familyId };
    }
    const issued = await this.issue(row.userId, meta, row.familyId);
    return { ok: true, userId: row.userId, issued };
  }

  async findActive(token: string) {
    if (!token) return null;
    const row = await this.prisma.refreshToken.findUnique({
      where: { tokenHash: hashToken(token) },
    });
    return row && !row.revokedAt && row.expiresAt > new Date() ? row : null;
  }

  async revoke(token: string): Promise<void> {
    if (!token) return;
    await this.prisma.refreshToken.updateMany({
      where: { tokenHash: hashToken(token), revokedAt: null },
      data: { revokedAt: new Date() },
    });
  }

  async revokeFamily(familyId: string): Promise<void> {
    await this.prisma.refreshToken.updateMany({
      where: { familyId, revokedAt: null },
      data: { revokedAt: new Date() },
    });
  }

  async revokeAllForUser(userId: string, exceptFamilyId?: string): Promise<void> {
    await this.prisma.refreshToken.updateMany({
      where: {
        userId,
        revokedAt: null,
        ...(exceptFamilyId ? { NOT: { familyId: exceptFamilyId } } : {}),
      },
      data: { revokedAt: new Date() },
    });
  }

  /** Active sessions = the newest non-revoked, non-expired token of each family. */
  listActive(userId: string) {
    return this.prisma.refreshToken.findMany({
      where: { userId, revokedAt: null, expiresAt: { gt: new Date() } },
      orderBy: { createdAt: 'desc' },
      select: { id: true, familyId: true, userAgent: true, ip: true, createdAt: true },
    });
  }
}
