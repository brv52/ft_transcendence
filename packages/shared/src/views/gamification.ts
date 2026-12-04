import type { AchievementTier } from '../constants/enums';
import type { LevelProgress } from '../domain/levels';

export interface AchievementView {
  code: string;
  name: string;
  description: string;
  icon: string;
  tier: AchievementTier;
  xpReward: number;
}

/** GET /achievements: every achievement with how many players hold it. */
export interface AchievementStat extends AchievementView {
  unlockedCount: number;
  /** 0..100, share of eligible (non-admin, non-banned) players. */
  unlockPct: number;
}

/** GET /users/:username/achievements and the profile. */
export interface UnlockedAchievement extends AchievementView {
  unlockedAt: string;
}

export interface XpEventView {
  amount: number;
  reason: string;
  refId: string | null;
  createdAt: string;
}

/** GET /users/me/progress */
export interface ProgressView extends LevelProgress {
  recentXp: XpEventView[];
}

/** GET /leaderboard/users rows (competition ranking by XP: ties share a rank). */
export interface LeaderboardRow {
  rank: number;
  user: { id: string; username: string; avatarUrl: string | null };
  team: { id: string; name: string; slug: string } | null;
  xp: number;
  level: number;
  achievementsCount: number;
}
