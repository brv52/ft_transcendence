/** GET /admin/stats (§10): dashboard counters. */
export interface AdminStats {
  users: { total: number; banned: number; online: number };
  teams: number;
  challenges: { published: number; inReview: number };
  solves: number;
  submissions: { lastHour: number; correctLastHour: number };
  activeInstances: number;
  openFlagShareAlerts: number;
}
