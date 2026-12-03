import type { ScoringType } from '../constants/enums';

export interface ScoringParams {
  scoringType: ScoringType;
  initialValue: number;
  minimumValue: number;
  decay: number;
}

/**
 * CTFd dynamic scoring (§12.1):
 *   value(s) = max(minimum, ceil(((minimum - initial) / decay²) · s² + initial))
 *
 * `solves` excludes admin solves. Scoring is retroactive: every solver holds the current value.
 * Defensive against bad input: negative/NaN solves are treated as 0, decay < 1 as 1.
 */
export function challengeValue(params: ScoringParams, solves: number): number {
  const { scoringType, initialValue, minimumValue } = params;
  if (scoringType === 'STATIC') return initialValue;
  const s = Number.isFinite(solves) && solves > 0 ? Math.floor(solves) : 0;
  const decay = Number.isFinite(params.decay) && params.decay >= 1 ? params.decay : 1;
  const raw = ((minimumValue - initialValue) / (decay * decay)) * s * s + initialValue;
  return Math.max(minimumValue, Math.ceil(raw));
}

export interface ScoreRowInput {
  teamId: string;
  score: number;
  lastSolveAt: Date | string | null;
}

/**
 * Rank rows: higher score first; ties broken by earlier lastSolveAt; teams that never solved
 * rank after teams that did at equal score; final tie-break by teamId for determinism.
 * Equal (score, lastSolveAt) pairs share a rank ("1224" ranking).
 */
export function rankScores<T extends ScoreRowInput>(rows: readonly T[]): (T & { rank: number })[] {
  const ts = (d: T['lastSolveAt']) =>
    d === null ? Number.POSITIVE_INFINITY : new Date(d).getTime();
  const sorted = [...rows].sort(
    (a, b) =>
      b.score - a.score ||
      ts(a.lastSolveAt) - ts(b.lastSolveAt) ||
      a.teamId.localeCompare(b.teamId),
  );
  let prev: T | undefined;
  let rank = 0;
  return sorted.map((row, i) => {
    if (!prev || prev.score !== row.score || ts(prev.lastSolveAt) !== ts(row.lastSolveAt)) {
      rank = i + 1;
    }
    prev = row;
    return { ...row, rank };
  });
}
