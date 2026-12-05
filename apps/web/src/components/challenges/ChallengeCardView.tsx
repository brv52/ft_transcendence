import { type ChallengeCard, type ChallengeCardGuest, isFullCard } from '@flaghub/shared';
import { CheckCircle2, Paperclip, Server } from 'lucide-react';
import { Link, useLocation } from 'react-router-dom';
import { cn } from '@/lib/utils';
import { DIFFICULTY_CLASS, DIFFICULTY_LABEL, pts } from './meta';

export function ChallengeCardView({
  challenge: c,
  color,
}: {
  challenge: ChallengeCard | ChallengeCardGuest;
  color: string;
}) {
  const { search } = useLocation();
  const full = isFullCard(c) ? c : null;
  const solved = !!full?.completedByMyTeam;
  const multiFlag = full && full.flags.length > 1;
  const captured = full ? full.flags.filter((f) => f.solvedByMyTeam).length : 0;
  return (
    <Link
      to={{ pathname: `/challenges/${c.slug}`, search }}
      className={cn(
        'group flex flex-col gap-3 rounded-lg border bg-card p-4 transition-colors hover:border-primary/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
        solved ? 'border-primary/50 bg-primary/5' : 'border-border',
      )}
      style={{ borderTopColor: color, borderTopWidth: 3 }}
      aria-label={`${c.title}${solved ? ' (solved)' : ''}`}
    >
      <div className="flex items-start justify-between gap-2">
        <h3 className="font-semibold leading-tight group-hover:text-primary">{c.title}</h3>
        {solved && <CheckCircle2 className="h-5 w-5 shrink-0 text-primary" aria-hidden />}
      </div>
      <div className="mt-auto flex items-center justify-between text-sm">
        <span className={cn('font-medium', DIFFICULTY_CLASS[c.difficulty])}>
          {DIFFICULTY_LABEL[c.difficulty]}
        </span>
        {full && <span className="font-mono font-semibold">{pts(full.value)}</span>}
      </div>
      {full && (
        <div className="flex items-center gap-3 text-xs text-muted-fg">
          <span>
            {full.solves} {full.solves === 1 ? 'solve' : 'solves'}
          </span>
          {multiFlag && (
            <span title={`${captured} of ${full.flags.length} flags captured`}>
              {captured}/{full.flags.length} flags
            </span>
          )}
          {full.instanceType !== 'NONE' && (
            <span className="inline-flex items-center gap-1" title="Has an instance">
              <Server className="h-3.5 w-3.5" aria-hidden />
              <span className="sr-only">Has an instance</span>
            </span>
          )}
          {full.hasFiles && (
            <span className="inline-flex items-center gap-1" title="Has files">
              <Paperclip className="h-3.5 w-3.5" aria-hidden />
              <span className="sr-only">Has files</span>
            </span>
          )}
        </div>
      )}
    </Link>
  );
}
