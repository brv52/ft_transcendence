import { Award } from 'lucide-react';
import { Link, useSearchParams } from 'react-router-dom';
import { Avatar } from '@/components/Avatar';
import { Pager } from '@/components/Pager';
import { SearchBox } from '@/components/SearchBox';
import { PageSpinner } from '@/components/ui/spinner';
import { errorMessage } from '@/lib/api';
import { useUrlPage } from '@/lib/paging';
import { LEADERBOARD_PAGE_SIZE, useLeaderboard } from '@/lib/queries';

/** `/leaderboard`: individual XP ranking with search and pagination in the URL. */
export function LeaderboardPage() {
  const [params] = useSearchParams();
  const q = params.get('q') ?? '';
  const [page, setPage] = useUrlPage();
  const lb = useLeaderboard(page, q);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <h1 className="text-2xl font-bold">Leaderboard</h1>
        <SearchBox label="Search players" placeholder="Username" />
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
            {lb.data.items.map((r) => (
              <li key={r.user.id} className="flex items-center gap-3 p-3 text-sm">
                <span className="w-10 text-right font-mono text-muted-fg">{r.rank}</span>
                <Avatar name={r.user.username} url={r.user.avatarUrl} />
                <div className="min-w-0 flex-1">
                  <Link to={`/users/${r.user.username}`} className="font-medium hover:text-primary">
                    {r.user.username}
                  </Link>
                  {r.team && (
                    <Link
                      to={`/teams/${r.team.slug}`}
                      className="block truncate text-xs text-muted-fg hover:text-primary"
                    >
                      {r.team.name}
                    </Link>
                  )}
                </div>
                <span className="hidden text-xs text-muted-fg sm:inline">
                  <Award className="mr-1 inline h-3.5 w-3.5" aria-hidden />
                  {r.achievementsCount}
                  <span className="sr-only"> achievements</span>
                </span>
                <span className="text-xs text-muted-fg">Lvl {r.level}</span>
                <span className="w-20 text-right font-mono font-semibold">{r.xp} XP</span>
              </li>
            ))}
          </ol>
          <Pager
            page={page}
            total={lb.data.total}
            pageSize={LEADERBOARD_PAGE_SIZE}
            onPage={setPage}
          />
        </>
      )}
    </div>
  );
}
