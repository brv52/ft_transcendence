import { describe, expect, it } from 'vitest';
import { fnv1a, identicon } from './identicon';

describe('identicon', () => {
  it('is deterministic and case-insensitive', () => {
    expect(identicon('alice')).toEqual(identicon('ALICE'));
    expect(identicon('alice')).not.toEqual(identicon('bob'));
  });

  it('is a mirrored 5×5 grid with a hue in range', () => {
    for (const name of ['alice', 'bob', 'pwners', 'x', '']) {
      const { hue, cells } = identicon(name);
      expect(hue).toBeGreaterThanOrEqual(0);
      expect(hue).toBeLessThan(360);
      expect(cells).toHaveLength(25);
      expect(cells.some(Boolean)).toBe(true);
      for (let r = 0; r < 5; r++) {
        expect(cells[r * 5]).toBe(cells[r * 5 + 4]);
        expect(cells[r * 5 + 1]).toBe(cells[r * 5 + 3]);
      }
    }
  });

  it('fnv1a matches reference vectors', () => {
    expect(fnv1a('')).toBe(0x811c9dc5);
    expect(fnv1a('a')).toBe(0xe40c292c);
    expect(fnv1a('foobar')).toBe(0xbf9cf968);
  });

  it('never yields an empty grid', () => {
    // Search a few names for one whose hash bits are all zero in the used range; fall back is covered either way.
    const names = Array.from({ length: 5000 }, (_, i) => `n${i}`);
    for (const n of names) expect(identicon(n).cells.some(Boolean)).toBe(true);
  });
});
