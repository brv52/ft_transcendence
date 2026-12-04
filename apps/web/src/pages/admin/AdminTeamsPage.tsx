import type { TeamListItem } from '@flaghub/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Trash2 } from 'lucide-react';
import { useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { toast } from 'sonner';
import { Pager } from '@/components/Pager';
import { SearchBox } from '@/components/SearchBox';
import { ConfirmDialog } from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import { PageSpinner } from '@/components/ui/spinner';
import { api, errorMessage } from '@/lib/api';
import { useUrlPage } from '@/lib/paging';
import { TEAMS_PAGE_SIZE, useTeams } from '@/lib/queries';

/** `/admin/teams`: every team; admins may delete any of them (members are notified). */
export function AdminTeamsPage() {
  const qc = useQueryClient();
  const [params] = useSearchParams();
  const [page, setPage] = useUrlPage();
  const teams = useTeams(page, params.get('q') ?? '');
  const [pending, setPending] = useState<TeamListItem | null>(null);
  const remove = useMutation({
    mutationFn: (t: TeamListItem) => api.delete(`/teams/${t.id}`),
    onSuccess: (_r, t) => {
      toast.success(`${t.name} was deleted`);
      for (const queryKey of [['teams'], ['team'], ['scoreboard'], ['admin']])
        void qc.invalidateQueries({ queryKey });
    },
    onError: (err) => toast.error(errorMessage(err)),
  });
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
        <p className="py-8 text-center text-muted-fg">No teams match.</p>
      ) : (
        <>
          <ul className="divide-y divide-border rounded-lg border border-border" aria-label="Teams">
            {teams.data.items.map((t) => (
              <li key={t.id} className="flex flex-wrap items-center gap-3 p-3 text-sm">
                <Link
                  to={`/teams/${t.slug}`}
                  className="min-w-0 flex-1 font-medium hover:text-primary"
                >
                  {t.name}
                </Link>
                <span className="text-xs text-muted-fg">
                  {t.memberCount} members · {t.solveCount} solves · {t.score} pts
                </span>
                <Button
                  size="icon"
                  variant="ghost"
                  onClick={() => setPending(t)}
                  aria-label={`Delete ${t.name}`}
                >
                  <Trash2 className="h-4 w-4 text-danger" aria-hidden />
                </Button>
              </li>
            ))}
          </ul>
          <Pager page={page} total={teams.data.total} pageSize={TEAMS_PAGE_SIZE} onPage={setPage} />
        </>
      )}
      {pending && (
        <ConfirmDialog
          open
          onOpenChange={(o) => !o && setPending(null)}
          title={`Delete ${pending.name}?`}
          description={
            pending.solveCount > 0
              ? `Its ${pending.solveCount} solves are removed and the scoreboard is recomputed. Members are notified.`
              : 'Members are removed and notified.'
          }
          confirmLabel="Delete team"
          danger
          onConfirm={() => {
            remove.mutate(pending);
            setPending(null);
          }}
        />
      )}
    </div>
  );
}
