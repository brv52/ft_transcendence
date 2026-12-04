import { Injectable } from '@nestjs/common';
import type { NotificationPayload } from '@flaghub/shared';
import type { Notification, NotificationType, Prisma } from '@prisma/client';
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
}
