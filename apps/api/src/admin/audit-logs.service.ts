import { type AuditLogView, type Paginated } from '@flaghub/shared';
import { Injectable } from '@nestjs/common';
import type { AuditLogQuery } from '@flaghub/shared';
import type { Prisma } from '@prisma/client';
import { pageArgs, paginated } from '../common/http/pagination';
import { PrismaService } from '../prisma/prisma.service';

@Injectable()
export class AuditLogsService {
  constructor(private readonly prisma: PrismaService) {}

  async list(q: AuditLogQuery): Promise<Paginated<AuditLogView>> {
    const where: Prisma.AuditLogWhereInput = {
      ...(q.action ? { action: q.action } : {}),
      ...(q.actorId ? { actorId: q.actorId } : {}),
      ...(q.from || q.to
        ? { createdAt: { ...(q.from ? { gte: q.from } : {}), ...(q.to ? { lte: q.to } : {}) } }
        : {}),
    };
    const [rows, total] = await Promise.all([
      this.prisma.auditLog.findMany({
        where,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        ...pageArgs(q),
        include: { actor: { select: { id: true, username: true } } },
      }),
      this.prisma.auditLog.count({ where }),
    ]);
    return paginated(
      rows.map((r) => ({
        id: r.id,
        action: r.action,
        actor: r.actor,
        targetType: r.targetType,
        targetId: r.targetId,
        meta: r.meta,
        ip: r.ip,
        createdAt: r.createdAt.toISOString(),
      })),
      total,
      q,
    );
  }
}
