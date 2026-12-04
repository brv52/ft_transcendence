/** 32-bit FNV-1a hash: stable, fast, good spread for short strings. */
export function fnv1a(s: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h >>> 0;
}

export interface IdenticonData {
  hue: number;
  /** 5×5 cells, row-major; mirrored left↔right so it reads as a symmetric glyph. */
  cells: boolean[];
}

/** Default avatar (§9 P4.7): the same name always yields the same pattern and colour. */
export function identicon(name: string): IdenticonData {
  const h = fnv1a(name.toLowerCase());
  const hue = h % 360;
  const cells: boolean[] = [];
  for (let row = 0; row < 5; row++) {
    for (let col = 0; col < 5; col++) {
      const c = col < 3 ? col : 4 - col;
      cells.push(((h >>> (row * 3 + c + 8)) & 1) === 1);
    }
  }
  // Never render an empty square.
  if (!cells.some(Boolean)) cells[12] = true;
  return { hue, cells };
}
