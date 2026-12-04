import { Droplet } from 'lucide-react';
import { Link } from 'react-router-dom';
import { Spinner } from '@/components/ui/spinner';
import { errorMessage } from '@/lib/api';
import { useChallengeSolves } from '@/lib/queries';

export function SolvesList({ challengeId, active }: { challengeId: string; active: boolean }) {
  const q = useChallengeSolves(challengeId, active);
  if (q.isPending) return <Spinner label="Loading solves" />;
  if (q.isError) return <p className="text-sm text-danger">{errorMessage(q.error)}</p>;
  if (q.data.length === 0)
    return <p className="text-sm text-muted-fg">No solves yet. Be the first!</p>;
  return (
    <ol className="divide-y divide-border">
      {q.data.map((s, i) => (
        <li key={`${s.team.id}-${s.createdAt}`} className="flex items-center gap-3 py-2 text-sm">
          <span className="w-6 text-right font-mono text-muted-fg">{i + 1}</span>
          <div className="min-w-0 flex-1">
            <Link to={`/teams/${s.team.slug}`} className="font-medium hover:text-primary">
              {s.team.name}
            </Link>
            {s.user && (
              <>
                {' · '}
                <Link to={`/users/${s.user.username}`} className="text-muted-fg hover:text-primary">
                  {s.user.username}
                </Link>
              </>
            )}
          </div>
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
    </ol>
  );
}
