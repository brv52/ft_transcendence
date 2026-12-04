import { z } from 'zod';
import { PAGINATION } from '../constants/limits';

export const Uuid = z.string().uuid();

/** Query-string pagination; coerces strings and clamps to the allowed range. */
export const PaginationQuery = z.object({
  page: z.coerce.number().int().min(1).default(PAGINATION.defaultPage),
  pageSize: z.coerce
    .number()
    .int()
    .min(1)
    .max(PAGINATION.maxPageSize)
    .default(PAGINATION.defaultPageSize),
});
export type PaginationQuery = z.infer<typeof PaginationQuery>;

export interface Paginated<T> {
  items: T[];
  page: number;
  pageSize: number;
  total: number;
}

/** Boolean query flag: accepts 1/0/true/false. */
export const QueryBool = z
  .union([z.boolean(), z.enum(['1', '0', 'true', 'false'])])
  .transform((v) => v === true || v === '1' || v === 'true');

/** Free-text search in list endpoints. */
export const SearchTerm = z.string().trim().max(64).optional();
