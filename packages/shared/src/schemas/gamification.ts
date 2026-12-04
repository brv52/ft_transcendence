import { type z } from 'zod';
import { PaginationQuery, SearchTerm } from './common';

/** GET /leaderboard/users */
export const LeaderboardQuery = PaginationQuery.extend({ q: SearchTerm });
export type LeaderboardQuery = z.infer<typeof LeaderboardQuery>;
