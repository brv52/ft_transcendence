import type { Paginated } from '../schemas/common';
import type { NotificationPayload } from '../ws/events';

/** GET /notifications: a page plus the total unread count (drives the navbar bell). */
export interface NotificationList extends Paginated<NotificationPayload> {
  unread: number;
}
