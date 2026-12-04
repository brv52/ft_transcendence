import type { SolveRef } from '@flaghub/shared';
import { Droplet } from 'lucide-react';

/** Solve history (profile and team pages); challenge titles only, never details. */
export function SolveTable({
  solves,
  showUser,
}: {
  solves: (SolveRef & { user?: { username: string } })[];
  showUser?: boolean;
}) {
  if (solves.length === 0) return <p className="text-sm text-muted-fg">No solves yet.</p>;
  return (
    <ul className="divide-y divide-border">
      {solves.map((s) => (
        <li
          key={`${s.challenge.id}-${s.createdAt}`}
          className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2 text-sm"
        >
          <span className="min-w-0 flex-1 font-medium">{s.challenge.title}</span>
          <span className="text-xs text-muted-fg">{s.challenge.category}</span>
          {showUser && s.user && <span className="text-xs text-muted-fg">{s.user.username}</span>}
          {s.firstBlood && (
            <span className="inline-flex items-center gap-1 text-xs text-danger">
              <Droplet className="h-3.5 w-3.5" aria-hidden /> First blood
            </span>
          )}
          <time dateTime={s.createdAt} className="text-xs text-muted-fg">
            {new Date(s.createdAt).toLocaleString()}
          </time>
        </li>
      ))}
    </ul>
  );
}
