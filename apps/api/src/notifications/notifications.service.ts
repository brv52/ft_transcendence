import { Injectable } from '@nestjs/common';
import type { NotificationType, Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';

type Db = Pick<Prisma.TransactionClient, 'notification'>;

/**
 * Persists user notifications. Real-time delivery over WebSocket is attached in the realtime
 * module; persisting first means nothing is lost for offline users.
 */
@Injectable()
export class NotificationsService {
  constructor(private readonly prisma: PrismaService) {}

  async notify(
    userId: string,
    type: NotificationType,
    payload: Prisma.InputJsonObject,
    db: Db = this.prisma,
  ): Promise<void> {
    await db.notification.create({ data: { userId, type, payload } });
  }

  async notifyMany(
    userIds: string[],
    type: NotificationType,
    payload: Prisma.InputJsonObject,
    db: Db = this.prisma,
  ): Promise<void> {
    if (userIds.length === 0) return;
    await db.notification.createMany({
      data: userIds.map((userId) => ({ userId, type, payload })),
    });
  }
}
