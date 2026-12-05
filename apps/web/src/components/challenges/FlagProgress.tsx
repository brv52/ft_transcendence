import type { ChallengeFlagView } from '@flaghub/shared';
import { CheckCircle2, Circle } from 'lucide-react';
import { pts } from './meta';

/**
 * Per-flag progress for a multi-flag challenge (§10.3): each flag shows its label, current value and
 * solve count, ticked once the player's team has captured it. Hidden for a single-flag challenge
 * (the header already shows the total and the solved badge).
 */
export function FlagProgress({ flags }: { flags: ChallengeFlagView[] }) {
  if (flags.length < 2) return null;
  const captured = flags.filter((f) => f.solvedByMyTeam).length;
  return (
    <section
      aria-labelledby="flags-heading"
      className="space-y-2 rounded-md border border-border p-3"
    >
      <div className="flex items-center justify-between">
        <h3 id="flags-heading" className="text-sm font-semibold">
          Flags
        </h3>
        <span className="text-xs text-muted-fg">
          {captured} / {flags.length} captured
        </span>
      </div>
      <ul className="space-y-1.5">
        {flags.map((f) => (
          <li key={f.name} className="flex items-center gap-2 text-sm">
            {f.solvedByMyTeam ? (
              <CheckCircle2 className="h-4 w-4 shrink-0 text-primary" aria-hidden />
            ) : (
              <Circle className="h-4 w-4 shrink-0 text-muted-fg" aria-hidden />
            )}
            <span className={f.solvedByMyTeam ? 'font-medium text-primary' : ''}>{f.label}</span>
            <span className="ml-auto flex items-center gap-3 text-xs text-muted-fg">
              <span className="font-mono">{pts(f.value)}</span>
              <span>
                {f.solves} {f.solves === 1 ? 'solve' : 'solves'}
              </span>
              <span className="sr-only">{f.solvedByMyTeam ? 'captured' : 'not captured'}</span>
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}
