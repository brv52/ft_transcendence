import { describe, expect, it } from 'vitest';
import { challengeValue, rankScores, type ScoringParams } from '../src';

const dyn: ScoringParams = {
  scoringType: 'DYNAMIC',
  initialValue: 500,
  minimumValue: 100,
  decay: 20,
};

describe('challengeValue', () => {
  it.each([
    [0, 500],
    [1, 499],
    [5, 475],
    [10, 400],
    [19, 139],
    [20, 100],
    [21, 100],
    [1000, 100],
  ])('dynamic 500/100/20 with %i solves → %i', (solves, expected) => {
    expect(challengeValue(dyn, solves)).toBe(expected);
  });

  it('rounds up fractional values (ceil)', () => {
    // (-900/49)*9 + 1000 = 834.69…
    expect(challengeValue({ ...dyn, initialValue: 1000, decay: 7 }, 3)).toBe(835);
  });

  it('is monotonically non-increasing in solves', () => {
    let prev = Infinity;
    for (let s = 0; s <= 50; s++) {
      const v = challengeValue(dyn, s);
      expect(v).toBeLessThanOrEqual(prev);
      expect(v).toBeGreaterThanOrEqual(dyn.minimumValue);
      prev = v;
    }
  });

  it('returns initialValue for STATIC scoring regardless of solves', () => {
    const p: ScoringParams = { ...dyn, scoringType: 'STATIC' };
    expect(challengeValue(p, 0)).toBe(500);
    expect(challengeValue(p, 999)).toBe(500);
  });

  it('treats negative, NaN and infinite solves as 0', () => {
    expect(challengeValue(dyn, -5)).toBe(500);
    expect(challengeValue(dyn, Number.NaN)).toBe(500);
    expect(challengeValue(dyn, Number.POSITIVE_INFINITY)).toBe(500);
  });

  it('floors fractional solve counts', () => {
    expect(challengeValue(dyn, 1.9)).toBe(challengeValue(dyn, 1));
  });

  it('guards decay below 1 (no division by zero)', () => {
    expect(challengeValue({ ...dyn, decay: 0 }, 1)).toBe(100);
    expect(challengeValue({ ...dyn, decay: 0 }, 0)).toBe(500);
  });

  it('handles minimum == initial', () => {
    expect(challengeValue({ ...dyn, minimumValue: 500 }, 10)).toBe(500);
  });
});

describe('rankScores', () => {
  const d = (s: string) => new Date(`2026-01-01T${s}:00Z`);

  it('sorts by score desc', () => {
    const r = rankScores([
      { teamId: 'a', score: 100, lastSolveAt: d('10:00') },
      { teamId: 'b', score: 300, lastSolveAt: d('10:00') },
    ]);
    expect(r.map((x) => [x.teamId, x.rank])).toEqual([
      ['b', 1],
      ['a', 2],
    ]);
  });

  it('breaks score ties by earlier lastSolveAt', () => {
    const r = rankScores([
      { teamId: 'late', score: 100, lastSolveAt: d('12:00') },
      { teamId: 'early', score: 100, lastSolveAt: d('09:00') },
    ]);
    expect(r[0]!.teamId).toBe('early');
    expect(r[1]!.rank).toBe(2);
  });

  it('puts teams without solves after solving teams with equal score', () => {
    const r = rankScores([
      { teamId: 'none', score: 0, lastSolveAt: null },
      { teamId: 'neg', score: 0, lastSolveAt: d('09:00') },
    ]);
    expect(r[0]!.teamId).toBe('neg');
  });

  it('assigns shared ranks for full ties and skips (1224)', () => {
    const r = rankScores([
      { teamId: 'a', score: 300, lastSolveAt: d('09:00') },
      { teamId: 'b', score: 200, lastSolveAt: d('10:00') },
      { teamId: 'c', score: 200, lastSolveAt: d('10:00') },
      { teamId: 'd', score: 100, lastSolveAt: d('10:00') },
    ]);
    expect(r.map((x) => x.rank)).toEqual([1, 2, 2, 4]);
    expect(r.map((x) => x.teamId)).toEqual(['a', 'b', 'c', 'd']);
  });

  it('accepts ISO strings and does not mutate the input', () => {
    const input = [
      { teamId: 'a', score: 1, lastSolveAt: '2026-01-01T10:00:00Z' },
      { teamId: 'b', score: 2, lastSolveAt: '2026-01-01T10:00:00Z' },
    ];
    const copy = structuredClone(input);
    rankScores(input);
    expect(input).toEqual(copy);
  });

  it('returns [] for empty input', () => {
    expect(rankScores([])).toEqual([]);
  });
});
