import type { Paginated, PaginationQuery } from '@flaghub/shared';

/** Prisma skip/take for a validated pagination query. */
export function pageArgs(q: PaginationQuery): { skip: number; take: number } {
  return { skip: (q.page - 1) * q.pageSize, take: q.pageSize };
}

export function paginated<T>(items: T[], total: number, q: PaginationQuery): Paginated<T> {
  return { items, page: q.page, pageSize: q.pageSize, total };
}
