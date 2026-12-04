/** GET /scoreboard/graph: cumulative score per team, one point per scoring event. */
export interface GraphSeries {
  teamId: string;
  name: string;
  points: { t: string; score: number }[];
}

/** GET /users (the individual XP leaderboard). */
export interface LeaderboardUser {
  id: string;
  username: string;
  avatarUrl: string | null;
  team: { id: string; name: string; slug: string } | null;
  xp: number;
  level: number;
}
