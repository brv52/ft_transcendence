import type { GraphSeries } from '@flaghub/shared';
import { useEffect, useRef, useState } from 'react';

/**
 * Categorical palette for the score chart, validated (lightness band, chroma, CVD and
 * normal-vision separation of adjacent pairs) against the app's card surfaces: light #fafafa,
 * dark #121714. Fixed order, never cycled; slots 9-10 reuse hues 1-2 with a dashed stroke.
 */
export const SERIES_LIGHT = [
  '#2a78d6',
  '#eb6834',
  '#1baf7a',
  '#eda100',
  '#e87ba4',
  '#008300',
  '#6250d6',
  '#e34948',
];
export const SERIES_DARK = [
  '#3987e5',
  '#d95926',
  '#199e70',
  '#c98500',
  '#d55181',
  '#008300',
  '#9085e9',
  '#e66767',
];
export const MAX_SERIES = 10;

export interface SeriesStyle {
  color: string;
  dashed: boolean;
}

export function seriesStyle(slot: number, dark: boolean): SeriesStyle {
  const palette = dark ? SERIES_DARK : SERIES_LIGHT;
  return { color: palette[slot % palette.length]!, dashed: slot >= palette.length };
}

/**
 * Colour follows the team, not its rank: a team keeps its slot while it stays on the chart; slots
 * freed by teams that drop off are reused by newcomers.
 */
export function assignSlots(prev: ReadonlyMap<string, number>, ids: string[]): Map<string, number> {
  const next = new Map<string, number>();
  for (const id of ids) if (prev.has(id)) next.set(id, prev.get(id)!);
  const used = new Set(next.values());
  let free = 0;
  for (const id of ids) {
    if (next.has(id)) continue;
    while (used.has(free)) free++;
    next.set(id, free);
    used.add(free);
  }
  return next;
}

export function useStableSlots(ids: string[]): Map<string, number> {
  const ref = useRef<Map<string, number>>(new Map());
  ref.current = assignSlots(ref.current, ids);
  return ref.current;
}

export type ChartRow = { t: number } & Record<string, number>;

/**
 * Turns per-team event series into rows for a step chart: every team starts at 0 at the first
 * event and carries its last score forward; a final row at `endAt` extends the lines to "now".
 */
export function buildChartRows(series: GraphSeries[], endAt?: number): ChartRow[] {
  const times = [...new Set(series.flatMap((s) => s.points.map((p) => Date.parse(p.t))))].sort(
    (a, b) => a - b,
  );
  if (times.length === 0) return [];
  const first = times[0]!;
  if (endAt !== undefined && endAt > times[times.length - 1]!) times.push(endAt);
  const cursor = new Map(series.map((s) => [s.teamId, { i: 0, score: 0 }]));
  const rows: ChartRow[] = [
    { t: first - 1, ...Object.fromEntries(series.map((s) => [s.teamId, 0])) } as ChartRow,
  ];
  for (const t of times) {
    const row = { t } as ChartRow;
    for (const s of series) {
      const c = cursor.get(s.teamId)!;
      while (c.i < s.points.length && Date.parse(s.points[c.i]!.t) <= t)
        c.score = s.points[c.i++]!.score;
      row[s.teamId] = c.score;
    }
    rows.push(row);
  }
  return rows;
}

/** Follows the `dark` class on <html> (set by the theme toggle). */
export function useIsDark(): boolean {
  const [dark, setDark] = useState(() => document.documentElement.classList.contains('dark'));
  useEffect(() => {
    const el = document.documentElement;
    const obs = new MutationObserver(() => setDark(el.classList.contains('dark')));
    obs.observe(el, { attributes: true, attributeFilter: ['class'] });
    return () => obs.disconnect();
  }, []);
  return dark;
}
