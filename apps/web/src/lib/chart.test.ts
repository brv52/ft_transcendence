import { act, renderHook } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import {
  assignSlots,
  buildChartRows,
  MAX_SERIES,
  seriesStyle,
  SERIES_DARK,
  SERIES_LIGHT,
  useIsDark,
  useStableSlots,
} from './chart';

const at = (m: number) => new Date(Date.UTC(2026, 0, 1, 0, m)).toISOString();
const ms = (m: number) => Date.UTC(2026, 0, 1, 0, m);

describe('chart helpers', () => {
  it('buildChartRows carries each team score forward as a step series starting at 0', () => {
    const rows = buildChartRows(
      [
        {
          teamId: 'a',
          name: 'A',
          points: [
            { t: at(1), score: 100 },
            { t: at(3), score: 250 },
          ],
        },
        { teamId: 'b', name: 'B', points: [{ t: at(2), score: 50 }] },
      ],
      ms(10),
    );
    expect(rows).toEqual([
      { t: ms(1) - 1, a: 0, b: 0 },
      { t: ms(1), a: 100, b: 0 },
      { t: ms(2), a: 100, b: 50 },
      { t: ms(3), a: 250, b: 50 },
      { t: ms(10), a: 250, b: 50 },
    ]);
  });

  it('buildChartRows: no events → no rows; an end before the last event is ignored; hint costs go negative', () => {
    expect(buildChartRows([])).toEqual([]);
    expect(buildChartRows([{ teamId: 'a', name: 'A', points: [] }])).toEqual([]);
    const rows = buildChartRows(
      [{ teamId: 'a', name: 'A', points: [{ t: at(5), score: -20 }] }],
      ms(1),
    );
    expect(rows.map((r) => r.a)).toEqual([0, -20]);
  });

  it('assignSlots keeps a team on its colour when ranks change and reuses freed slots', () => {
    const one = assignSlots(new Map(), ['a', 'b', 'c']);
    expect([...one]).toEqual([
      ['a', 0],
      ['b', 1],
      ['c', 2],
    ]);
    const two = assignSlots(one, ['c', 'a', 'b']);
    expect(two.get('c')).toBe(2);
    const three = assignSlots(two, ['c', 'd', 'a']);
    expect(three.get('d')).toBe(1);
    expect(three.has('b')).toBe(false);
  });

  it('series 9 and 10 reuse the first hues with a dashed stroke; dark mode uses its own steps', () => {
    expect(seriesStyle(0, false)).toEqual({ color: SERIES_LIGHT[0], dashed: false });
    expect(seriesStyle(8, false)).toEqual({ color: SERIES_LIGHT[0], dashed: true });
    expect(seriesStyle(MAX_SERIES - 1, true)).toEqual({ color: SERIES_DARK[1], dashed: true });
  });

  it('useStableSlots remembers across renders; useIsDark follows the html class', async () => {
    const { result, rerender } = renderHook(({ ids }) => useStableSlots(ids), {
      initialProps: { ids: ['x', 'y'] },
    });
    rerender({ ids: ['y', 'x'] });
    expect(result.current.get('x')).toBe(0);

    document.documentElement.classList.add('dark');
    const dark = renderHook(() => useIsDark());
    expect(dark.result.current).toBe(true);
    await act(async () => {
      document.documentElement.classList.remove('dark');
      await Promise.resolve();
    });
    expect(dark.result.current).toBe(false);
  });
});
