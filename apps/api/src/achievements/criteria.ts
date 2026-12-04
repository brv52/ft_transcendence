import { CATEGORY_MASTER_MIN_CHALLENGES, type Difficulty } from '@flaghub/shared';

/** Everything the solve-triggered achievements depend on, gathered once per solve. */
export interface SolveFacts {
  /** Solves credited to this user (including the new one). */
  personalSolves: number;
  firstBlood: boolean;
  solvedAt: Date;
  difficulty: Difficulty;
  /** Hints of this challenge unlocked by the solver's team. */
  teamHintUnlocks: number;
  /** Start of the team's latest instance of this challenge before the solve, if any. */
  instanceStartedAt: Date | null;
  categoryCode: string;
  categoryPublished: number;
  /** Published challenges of the category the team completed (every flag). */
  categorySolvedByTeam: number;
  /** Name of the captured flag (`flag` for single-flag challenges). */
  flagName: string;
  flagCount: number;
  /** This solve completed the challenge for the team. */
  completed: boolean;
  isLab: boolean;
}

export const SPEEDRUN_WINDOW_MS = 10 * 60_000;
/** NIGHT_OWL window, server-local hours: [start, end). */
export const NIGHT_OWL_HOURS = [2, 5] as const;

/**
 * Achievement codes a solve qualifies for (§12.4); the service drops ones already unlocked.
 * `personalSolves` counts distinct challenges; NO_HINTS, SPEEDRUN and CATEGORY_MASTER need the
 * challenge completed (for a single-flag challenge, every solve completes it).
 */
export function solveAchievementCodes(f: SolveFacts): string[] {
  const codes: string[] = [];
  if (f.personalSolves >= 1) codes.push('FIRST_SOLVE');
  if (f.firstBlood) codes.push('FIRST_BLOOD');
  if (f.personalSolves >= 5) codes.push('FIVE_SOLVES');
  if (f.personalSolves >= 20) codes.push('TWENTY_SOLVES');
  const hour = f.solvedAt.getHours();
  if (hour >= NIGHT_OWL_HOURS[0] && hour < NIGHT_OWL_HOURS[1]) codes.push('NIGHT_OWL');
  if (f.flagName === 'user') codes.push('USER_OWN');
  if (f.flagName === 'root') codes.push('ROOT_OWN');
  if (!f.completed) return codes;
  if (f.flagCount > 1) codes.push('FULL_PWN');
  if (f.isLab) codes.push('PIVOT');
  if ((f.difficulty === 'HARD' || f.difficulty === 'INSANE') && f.teamHintUnlocks === 0)
    codes.push('NO_HINTS');
  if (f.instanceStartedAt) {
    const elapsed = f.solvedAt.getTime() - f.instanceStartedAt.getTime();
    if (elapsed >= 0 && elapsed <= SPEEDRUN_WINDOW_MS) codes.push('SPEEDRUN');
  }
  if (
    f.categoryPublished >= CATEGORY_MASTER_MIN_CHALLENGES &&
    f.categorySolvedByTeam >= f.categoryPublished
  )
    codes.push(f.categoryCode);
  return codes;
}
