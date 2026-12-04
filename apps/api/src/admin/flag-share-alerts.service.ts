import { Injectable } from '@nestjs/common';
import type { FlagShareAlertPayload, FlagShareAlertQuery } from '@flaghub/shared';
import type { Prisma } from '@prisma/client';
import { AuditService } from '../audit/audit.service';
import type { AuthUser } from '../auth/auth.types';
import { AppException } from '../common/errors/app.exception';
import { pageArgs, paginated } from '../common/http/pagination';
import { fileUrl } from '../auth/user.mapper';
import { PrismaService } from '../prisma/prisma.service';

export const FLAG_SHARE_ALERT_INCLUDE = {
  challenge: { select: { id: true, title: true } },
  ownerTeam: { select: { id: true, name: true } },
  submitterTeam: { select: { id: true, name: true } },
  submission: { select: { user: { select: { id: true, username: true, avatarFileId: true } } } },
} as const;

export type AlertRow = Prisma.FlagShareAlertGetPayload<{
  include: typeof FLAG_SHARE_ALERT_INCLUDE;
}>;

export function toFlagShareAlertView(
  a: AlertRow,
): FlagShareAlertPayload & { resolvedAt: string | null } {
  const u = a.submission.user;
  return {
    id: a.id,
    challenge: a.challenge,
    ownerTeam: a.ownerTeam,
    submitterTeam: a.submitterTeam,
    submitter: { id: u.id, username: u.username, avatarUrl: fileUrl(u.avatarFileId) },
    createdAt: a.createdAt.toISOString(),
    resolvedAt: a.resolvedAt?.toISOString() ?? null,
  };
}

/** Flag-sharing alerts raised by the submit endpoint (§12.2): review and resolve. */
@Injectable()
export class FlagShareAlertsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  async list(q: FlagShareAlertQuery) {
    const where: Prisma.FlagShareAlertWhereInput = {
      ...(q.resolved === undefined ? {} : { resolvedAt: q.resolved ? { not: null } : null }),
      ...(q.challengeId ? { challengeId: q.challengeId } : {}),
    };
    const [rows, total] = await Promise.all([
      this.prisma.flagShareAlert.findMany({
        where,
        include: FLAG_SHARE_ALERT_INCLUDE,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        ...pageArgs(q),
      }),
      this.prisma.flagShareAlert.count({ where }),
    ]);
    return paginated(
      rows.map((r) => toFlagShareAlertView(r)),
      total,
      q,
    );
  }

  async resolve(id: string, admin: AuthUser) {
    const a = await this.prisma.flagShareAlert.findUnique({ where: { id } });
    if (!a) throw AppException.notFound('Alert not found');
    if (a.resolvedAt) throw AppException.conflict('Alert is already resolved');
    const updated = await this.prisma.flagShareAlert.update({
      where: { id },
      data: { resolvedAt: new Date() },
      include: FLAG_SHARE_ALERT_INCLUDE,
    });
    await this.audit.log({
      actorId: admin.id,
      action: 'FLAG_SHARE_RESOLVE',
      targetType: 'FlagShareAlert',
      targetId: id,
      meta: { ownerTeamId: a.ownerTeamId, submitterTeamId: a.submitterTeamId },
    });
    return toFlagShareAlertView(updated);
  }
}
