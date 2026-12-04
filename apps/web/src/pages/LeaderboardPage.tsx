import { ChevronLeft, ChevronRight, Search } from 'lucide-react';
import { useEffect, useId, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { PageSpinner } from '@/components/ui/spinner';
import { errorMessage } from '@/lib/api';
import { LEADERBOARD_PAGE_SIZE, useLeaderboard } from '@/lib/queries';

/** `/leaderboard`: individual XP ranking with search and pagination in the URL. */
export function LeaderboardPage() {
  const [params, setParams] = useSearchParams();
  const page = Math.max(1, Number.parseInt(params.get('page') ?? '1', 10) || 1);
  const q = params.get('q') ?? '';
  const [term, setTerm] = useState(q);
  const searchId = useId();
  const lb = useLeaderboard(page, q);

  // Debounced search; a new term restarts at page 1.
  useEffect(() => {
    if (term.trim() === q) return;
    const t = setTimeout(() => {
      setParams(term.trim() ? { q: term.trim() } : {}, { replace: true });
    }, 300);
    return () => clearTimeout(t);
  }, [term, q, setParams]);

  const goto = (p: number) =>
    setParams((prev) => {
      const next = new URLSearchParams(prev);
      if (p > 1) next.set('page', String(p));
      else next.delete('page');
      return next;
    });
  const pages = lb.data ? Math.max(1, Math.ceil(lb.data.total / LEADERBOARD_PAGE_SIZE)) : 1;
  const offset = (page - 1) * LEADERBOARD_PAGE_SIZE;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <h1 className="text-2xl font-bold">Leaderboard</h1>
        <div className="grid gap-1">
          <Label htmlFor={searchId}>Search players</Label>
          <div className="relative">
            <Search
              className="pointer-events-none absolute left-3 top-3 h-4 w-4 text-muted-fg"
              aria-hidden
            />
            <Input
              id={searchId}
              type="search"
              value={term}
              onChange={(e) => setTerm(e.target.value)}
              placeholder="Username"
              className="w-64 pl-9"
              maxLength={64}
            />
          </div>
        </div>
      </div>
      {lb.isPending ? (
        <PageSpinner />
      ) : lb.isError ? (
        <p role="alert" className="text-danger">
          {errorMessage(lb.error)}
        </p>
      ) : lb.data.items.length === 0 ? (
        <p className="py-8 text-center text-muted-fg">
          {q ? `No players match “${q}”.` : 'No players yet.'}
        </p>
      ) : (
        <>
          <ol
            className="divide-y divide-border rounded-lg border border-border"
            aria-label="Players"
          >
            {lb.data.items.map((u, i) => (
              <li key={u.id} className="flex items-center gap-3 p-3 text-sm">
                <span className="w-10 text-right font-mono text-muted-fg">{offset + i + 1}</span>
                <span
                  className="flex h-8 w-8 shrink-0 items-center justify-center overflow-hidden rounded-full bg-muted font-semibold uppercase"
                  aria-hidden
                >
                  {u.avatarUrl ? (
                    <img src={u.avatarUrl} alt="" className="h-full w-full object-cover" />
                  ) : (
                    u.username[0]
                  )}
                </span>
                <div className="min-w-0 flex-1">
                  <Link to={`/users/${u.username}`} className="font-medium hover:text-primary">
                    {u.username}
                  </Link>
                  {u.team && (
                    <Link
                      to={`/teams/${u.team.slug}`}
                      className="block truncate text-xs text-muted-fg hover:text-primary"
                    >
                      {u.team.name}
                    </Link>
                  )}
                </div>
                <span className="text-xs text-muted-fg">Lvl {u.level}</span>
                <span className="w-20 text-right font-mono font-semibold">{u.xp} XP</span>
              </li>
            ))}
          </ol>
          <nav className="flex items-center justify-between" aria-label="Pagination">
            <Button variant="outline" size="sm" onClick={() => goto(page - 1)} disabled={page <= 1}>
              <ChevronLeft className="h-4 w-4" aria-hidden /> Previous
            </Button>
            <span className="text-sm text-muted-fg">
              Page {page} of {pages}
            </span>
            <Button
              variant="outline"
              size="sm"
              onClick={() => goto(page + 1)}
              disabled={page >= pages}
            >
              Next <ChevronRight className="h-4 w-4" aria-hidden />
            </Button>
          </nav>
        </>
      )}
    </div>
  );
}
