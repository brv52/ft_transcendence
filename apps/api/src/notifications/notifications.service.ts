import { Injectable } from '@nestjs/common';
import type { NotificationList, NotificationListQuery, NotificationPayload } from '@flaghub/shared';
import type { Notification, NotificationType, Prisma } from '@prisma/client';
import { AppException } from '../common/errors/app.exception';
import { pageArgs } from '../common/http/pagination';
import { PrismaService } from '../prisma/prisma.service';
import { RealtimeService } from '../realtime/realtime.service';

type Db = Pick<Prisma.TransactionClient, 'notification'>;

export function toNotificationPayload(n: Notification): NotificationPayload {
  return {
    id: n.id,
    type: n.type,
    payload: n.payload as Record<string, unknown>,
    readAt: n.readAt?.toISOString() ?? null,
    createdAt: n.createdAt.toISOString(),
  };
}

/**
 * Persists user notifications, then pushes them live (`notification:new`). Persisting first means
 * nothing is lost for offline users. Callers must not pass an open transaction they may still roll
 * back: the push happens immediately.
 */
@Injectable()
export class NotificationsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly realtime: RealtimeService,
  ) {}

  async notify(
    userId: string,
    type: NotificationType,
    payload: Prisma.InputJsonObject,
    db: Db = this.prisma,
  ): Promise<void> {
    const n = await db.notification.create({ data: { userId, type, payload } });
    this.realtime.toUser(userId, 'notification:new', toNotificationPayload(n));
  }

  async notifyMany(
    userIds: string[],
    type: NotificationType,
    payload: Prisma.InputJsonObject,
    db: Db = this.prisma,
  ): Promise<void> {
    if (userIds.length === 0) return;
    const rows = await db.notification.createManyAndReturn({
      data: userIds.map((userId) => ({ userId, type, payload })),
    });
    for (const n of rows)
      this.realtime.toUser(n.userId, 'notification:new', toNotificationPayload(n));
  }

  // ---- Inbox (REST) ---------------------------------------------------------------------------

  async list(userId: string, q: NotificationListQuery): Promise<NotificationList> {
    const where: Prisma.NotificationWhereInput = { userId, ...(q.unread ? { readAt: null } : {}) };
    const [rows, total, unread] = await Promise.all([
      this.prisma.notification.findMany({
        where,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        ...pageArgs(q),
      }),
      this.prisma.notification.count({ where }),
      this.prisma.notification.count({ where: { userId, readAt: null } }),
    ]);
    return {
      items: rows.map(toNotificationPayload),
      page: q.page,
      pageSize: q.pageSize,
      total,
      unread,
    };
  }

  /** Someone else's notification is reported as missing (no IDOR oracle). Idempotent. */
  async markRead(userId: string, id: string): Promise<NotificationPayload> {
    const n = await this.prisma.notification.findFirst({ where: { id, userId } });
    if (!n) throw AppException.notFound('Notification not found');
    if (n.readAt) return toNotificationPayload(n);
    return toNotificationPayload(
      await this.prisma.notification.update({ where: { id }, data: { readAt: new Date() } }),
    );
  }

  async markAllRead(userId: string): Promise<{ updated: number }> {
    const { count } = await this.prisma.notification.updateMany({
      where: { userId, readAt: null },
      data: { readAt: new Date() },
    });
    return { updated: count };
  }
}
