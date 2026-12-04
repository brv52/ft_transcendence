import { type z } from 'zod';
import { PaginationQuery, QueryBool } from './common';

/** GET /notifications */
export const NotificationListQuery = PaginationQuery.extend({ unread: QueryBool.optional() });
export type NotificationListQuery = z.infer<typeof NotificationListQuery>;
