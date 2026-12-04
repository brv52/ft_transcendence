import type { ChallengeState } from '@flaghub/shared';
import { Plus } from 'lucide-react';
import { Link, useSearchParams } from 'react-router-dom';
import { StateBadge } from '@/components/author/StateBadge';
import { DIFFICULTY_LABEL } from '@/components/challenges/meta';
import { Button } from '@/components/ui/button';
import { PageSpinner } from '@/components/ui/spinner';
import { errorMessage } from '@/lib/api';
import { STATE_LABEL } from '@/lib/author';
import { useAuth } from '@/lib/auth';
import { useAuthorChallenges } from '@/lib/queries';
import { cn } from '@/lib/utils';

const FILTERS: (ChallengeState | 'ALL')[] = ['ALL', 'DRAFT', 'REVIEW', 'PUBLISHED', 'ARCHIVED'];

/** `/author`: my challenges (admins see all) with a state filter. */
export function AuthorPage() {
  const { hasRole } = useAuth();
  const list = useAuthorChallenges();
  const [params, setParams] = useSearchParams();
  const raw = params.get('state');
  const filter = FILTERS.includes(raw as ChallengeState) ? (raw as ChallengeState) : 'ALL';
  const items = (list.data ?? []).filter((c) => filter === 'ALL' || c.state === filter);
  const count = (s: ChallengeState) => list.data?.filter((c) => c.state === s).length ?? 0;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl font-bold">
          {hasRole('ADMIN') ? 'All challenges' : 'My challenges'}
        </h1>
        <Button asChild>
          <Link to="/author/challenges/new">
            <Plus className="h-4 w-4" aria-hidden /> New challenge
          </Link>
        </Button>
      </div>
      <div className="flex flex-wrap gap-2" role="group" aria-label="Filter by state">
        {FILTERS.map((f) => (
          <Button
            key={f}
            size="sm"
            variant={f === filter ? 'default' : 'outline'}
            aria-pressed={f === filter}
            onClick={() => setParams(f === 'ALL' ? {} : { state: f }, { replace: true })}
          >
            {f === 'ALL' ? 'All' : `${STATE_LABEL[f]} (${count(f)})`}
          </Button>
        ))}
      </div>
      {list.isPending ? (
        <PageSpinner />
      ) : list.isError ? (
        <p role="alert" className="text-danger">
          {errorMessage(list.error)}
        </p>
      ) : items.length === 0 ? (
        <p className="py-8 text-center text-muted-fg">
          {list.data.length === 0
            ? 'No challenges yet. Create your first one!'
            : 'Nothing in this state.'}
        </p>
      ) : (
        <ul
          className="divide-y divide-border rounded-lg border border-border"
          aria-label="Challenges"
        >
          {items.map((c) => (
            <li key={c.id}>
              <Link
                to={`/author/challenges/${c.id}`}
                className={cn('flex flex-wrap items-center gap-3 p-3 text-sm hover:bg-muted/50')}
              >
                <span className="min-w-0 flex-1">
                  <span className="font-medium">{c.title}</span>
                  <span className="block text-xs text-muted-fg">
                    {c.category.name} · {DIFFICULTY_LABEL[c.difficulty]}
                    {c.author && hasRole('ADMIN') ? ` · by ${c.author.username}` : ''}
                  </span>
                </span>
                <span className="font-mono text-xs text-muted-fg">{c.initialValue} pts</span>
                <StateBadge state={c.state} />
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
