/**
 * Gamification level curve (§12.4):
 *   level(xp)    = floor(sqrt(xp / 100)) + 1
 *   xpForLevel(n) = 100 · (n − 1)²
 */
export function levelForXp(xp: number): number {
  const safe = Number.isFinite(xp) && xp > 0 ? xp : 0;
  let level = Math.floor(Math.sqrt(safe / 100)) + 1;
  // Guard against floating point error at exact boundaries (e.g. sqrt(4) = 1.9999…).
  while (xpForLevel(level + 1) <= safe) level++;
  while (level > 1 && xpForLevel(level) > safe) level--;
  return level;
}

export function xpForLevel(level: number): number {
  const n = Math.max(1, Math.floor(level));
  return 100 * (n - 1) * (n - 1);
}

export interface LevelProgress {
  xp: number;
  level: number;
  xpForCurrent: number;
  xpForNext: number;
  /** 0..1 progress within the current level. */
  progress: number;
}

export function levelProgress(xp: number): LevelProgress {
  const safe = Number.isFinite(xp) && xp > 0 ? Math.floor(xp) : 0;
  const level = levelForXp(safe);
  const xpForCurrent = xpForLevel(level);
  const xpForNext = xpForLevel(level + 1);
  return {
    xp: safe,
    level,
    xpForCurrent,
    xpForNext,
    progress: (safe - xpForCurrent) / (xpForNext - xpForCurrent),
  };
}

/** XP for a solve: round(value_at_solve / 10). */
export function solveXp(valueAtSolve: number): number {
  return Math.max(0, Math.round(valueAtSolve / 10));
}

export const FIRST_BLOOD_XP = 50;
