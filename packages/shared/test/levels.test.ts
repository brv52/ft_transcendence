import { describe, expect, it } from 'vitest';
import { FIRST_BLOOD_XP, levelForXp, levelProgress, solveXp, xpForLevel } from '../src';

describe('levels', () => {
  it.each([
    [0, 1],
    [99, 1],
    [100, 2],
    [399, 2],
    [400, 3],
    [899, 3],
    [900, 4],
    [10_000, 11],
  ])('xp %i → level %i', (xp, level) => {
    expect(levelForXp(xp)).toBe(level);
  });

  it('is consistent with xpForLevel at every boundary', () => {
    for (let n = 1; n <= 200; n++) {
      expect(levelForXp(xpForLevel(n))).toBe(n);
      if (n > 1) expect(levelForXp(xpForLevel(n) - 1)).toBe(n - 1);
    }
  });

  it('treats negative / NaN xp as 0', () => {
    expect(levelForXp(-50)).toBe(1);
    expect(levelForXp(Number.NaN)).toBe(1);
  });

  it('xpForLevel clamps below 1 and floors', () => {
    expect(xpForLevel(0)).toBe(0);
    expect(xpForLevel(-3)).toBe(0);
    expect(xpForLevel(2.7)).toBe(100);
  });

  it('levelProgress reports bounds and fractional progress', () => {
    expect(levelProgress(250)).toEqual({
      xp: 250,
      level: 2,
      xpForCurrent: 100,
      xpForNext: 400,
      progress: 0.5,
    });
    expect(levelProgress(0).progress).toBe(0);
    expect(levelProgress(-10)).toMatchObject({ xp: 0, level: 1 });
  });

  it('solveXp is value/10 rounded and never negative', () => {
    expect(solveXp(500)).toBe(50);
    expect(solveXp(455)).toBe(46);
    expect(solveXp(454)).toBe(45);
    expect(solveXp(-100)).toBe(0);
    expect(FIRST_BLOOD_XP).toBe(50);
  });
});
