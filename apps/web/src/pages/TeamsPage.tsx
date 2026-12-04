import { Users } from 'lucide-react';
import { Link, useSearchParams } from 'react-router-dom';
import { Avatar } from '@/components/Avatar';
import { Pager } from '@/components/Pager';
import { SearchBox } from '@/components/SearchBox';
import { PageSpinner } from '@/components/ui/spinner';
import { errorMessage } from '@/lib/api';
import { useUrlPage } from '@/lib/paging';
import { TEAMS_PAGE_SIZE, useTeams } from '@/lib/queries';

/** `/teams`: every team with rank, score and size. */
export function TeamsPage() {
  const [params] = useSearchParams();
  const q = params.get('q') ?? '';
  const [page, setPage] = useUrlPage();
  const teams = useTeams(page, q);
  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <h1 className="text-2xl font-bold">Teams</h1>
        <SearchBox label="Search teams" placeholder="Team name" />
      </div>
      {teams.isPending ? (
        <PageSpinner />
      ) : teams.isError ? (
        <p role="alert" className="text-danger">
          {errorMessage(teams.error)}
        </p>
      ) : teams.data.items.length === 0 ? (
        <p className="py-8 text-center text-muted-fg">
          {q ? `No teams match “${q}”.` : 'No teams yet.'}
        </p>
      ) : (
        <>
          <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3" aria-label="Teams">
            {teams.data.items.map((t) => (
              <li key={t.id}>
                <Link
                  to={`/teams/${t.slug}`}
                  className="flex h-full items-start gap-3 rounded-lg border border-border bg-card p-4 hover:border-primary/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  <Avatar name={t.name} url={t.avatarUrl} size="lg" />
                  <div className="min-w-0 flex-1 space-y-1">
                    <p className="truncate font-semibold">{t.name}</p>
                    {t.description && (
                      <p className="line-clamp-2 text-xs text-muted-fg">{t.description}</p>
                    )}
                    <p className="flex flex-wrap gap-x-3 text-xs text-muted-fg">
                      <span>{t.rank ? `#${t.rank}` : 'Unranked'}</span>
                      <span className="font-mono">{t.score} pts</span>
                      <span className="inline-flex items-center gap-1">
                        <Users className="h-3 w-3" aria-hidden /> {t.memberCount}
                        <span className="sr-only">members</span>
                      </span>
                    </p>
                  </div>
                </Link>
              </li>
            ))}
          </ul>
          <Pager page={page} total={teams.data.total} pageSize={TEAMS_PAGE_SIZE} onPage={setPage} />
        </>
      )}
    </div>
  );
}
