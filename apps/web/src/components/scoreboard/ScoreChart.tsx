import type { GraphSeries } from '@flaghub/shared';
import { useMemo } from 'react';
import {
  CartesianGrid,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { buildChartRows, type ChartRow, seriesStyle, useIsDark, useStableSlots } from '@/lib/chart';

const fmtTime = (span: number) => (t: number) =>
  new Date(t).toLocaleString(
    undefined,
    span > 36 * 3600_000
      ? { month: 'short', day: 'numeric', hour: '2-digit' }
      : { hour: '2-digit', minute: '2-digit' },
  );

function Swatch({ color, dashed }: { color: string; dashed: boolean }) {
  return (
    <svg width="18" height="8" aria-hidden className="shrink-0">
      <line
        x1="1"
        y1="4"
        x2="17"
        y2="4"
        stroke={color}
        strokeWidth="2"
        strokeLinecap="round"
        strokeDasharray={dashed ? '4 3' : undefined}
      />
    </svg>
  );
}

/** Top-10 score over time (step lines), HTML legend, crosshair tooltip ranked by score. */
export function ScoreChart({ series, endAt }: { series: GraphSeries[]; endAt?: number }) {
  const dark = useIsDark();
  const slots = useStableSlots(series.map((s) => s.teamId));
  const rows = useMemo(() => buildChartRows(series, endAt), [series, endAt]);
  const styleOf = (id: string) => seriesStyle(slots.get(id) ?? 0, dark);
  const span = rows.length ? rows[rows.length - 1]!.t - rows[0]!.t : 0;
  const nameOf = new Map(series.map((s) => [s.teamId, s.name]));

  if (rows.length === 0) {
    return (
      <p className="py-16 text-center text-sm text-muted-fg">
        The chart appears after the first solve.
      </p>
    );
  }
  const axis = dark ? '#8a9a90' : '#5c6660';
  const grid = dark ? '#1f2a23' : '#e6ebe8';
  return (
    <figure className="space-y-3">
      <div
        className="h-72 w-full"
        role="img"
        aria-label={`Score over time for the top ${series.length} teams`}
      >
        <ResponsiveContainer width="100%" height="100%">
          <LineChart data={rows} margin={{ top: 8, right: 16, bottom: 0, left: 0 }}>
            <CartesianGrid stroke={grid} vertical={false} />
            <XAxis
              dataKey="t"
              type="number"
              scale="time"
              domain={['dataMin', 'dataMax']}
              tickFormatter={fmtTime(span)}
              stroke={axis}
              tick={{ fontSize: 12 }}
              tickLine={false}
              minTickGap={40}
            />
            <YAxis
              stroke={axis}
              tick={{ fontSize: 12 }}
              tickLine={false}
              axisLine={false}
              width={48}
            />
            <Tooltip
              cursor={{ stroke: axis, strokeDasharray: '3 3' }}
              content={({ active, payload, label }) => {
                if (!active || !payload?.length) return null;
                const row = payload[0]!.payload as ChartRow;
                const ranked = series
                  .map((s) => s.teamId)
                  .sort((a, b) => (row[b] ?? 0) - (row[a] ?? 0));
                return (
                  <div className="rounded-md border border-border bg-bg p-2 text-xs shadow-lg">
                    <p className="mb-1 font-medium">{new Date(label as number).toLocaleString()}</p>
                    <ul className="space-y-0.5">
                      {ranked.map((id) => (
                        <li key={id} className="flex items-center gap-2">
                          <Swatch {...styleOf(id)} />
                          <span className="flex-1">{nameOf.get(id)}</span>
                          <span className="font-mono">{row[id]}</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                );
              }}
            />
            {series.map((s) => {
              const st = styleOf(s.teamId);
              return (
                <Line
                  key={s.teamId}
                  dataKey={s.teamId}
                  name={s.name}
                  type="stepAfter"
                  stroke={st.color}
                  strokeWidth={2}
                  strokeDasharray={st.dashed ? '6 4' : undefined}
                  dot={false}
                  activeDot={{ r: 4, strokeWidth: 2, stroke: dark ? '#121714' : '#fafafa' }}
                  isAnimationActive={false}
                />
              );
            })}
          </LineChart>
        </ResponsiveContainer>
      </div>
      <figcaption>
        <ul className="flex flex-wrap gap-x-4 gap-y-1 text-xs" aria-label="Legend">
          {series.map((s) => (
            <li key={s.teamId} className="flex items-center gap-1.5">
              <Swatch {...styleOf(s.teamId)} />
              {s.name}
            </li>
          ))}
        </ul>
      </figcaption>
    </figure>
  );
}
