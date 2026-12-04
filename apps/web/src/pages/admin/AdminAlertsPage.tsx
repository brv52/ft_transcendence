import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Check } from 'lucide-react';
import { Link, useSearchParams } from 'react-router-dom';
import { toast } from 'sonner';
import { Pager } from '@/components/Pager';
import { Button } from '@/components/ui/button';
import { PageSpinner } from '@/components/ui/spinner';
import { ADMIN_PAGE_SIZE, useFlagAlerts } from '@/lib/admin-queries';
import { api, errorMessage } from '@/lib/api';
import { useUrlPage } from '@/lib/paging';

/** `/admin/alerts`: a team submitted another team's dynamic flag (§12.2). Live via `admin:flag-share`. */
export function AdminAlertsPage() {
  const qc = useQueryClient();
  const [params, setParams] = useSearchParams();
  const [page, setPage] = useUrlPage();
  const resolved = params.get('resolved') === '1';
  const list = useFlagAlerts({ page, resolved });
  const resolve = useMutation({
    mutationFn: (id: string) => api.post(`/admin/flag-share-alerts/${id}/resolve`),
    onSuccess: () => {
      toast.success('Alert resolved');
      void qc.invalidateQueries({ queryKey: ['admin'] });
    },
    onError: (err) => toast.error(errorMessage(err)),
  });
  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl font-bold">Flag-sharing alerts</h1>
        <div className="flex gap-2">
          <Button
            size="sm"
            variant={resolved ? 'outline' : 'default'}
            aria-pressed={!resolved}
            onClick={() => setParams({}, { replace: true })}
          >
            Open
          </Button>
          <Button
            size="sm"
            variant={resolved ? 'default' : 'outline'}
            aria-pressed={resolved}
            onClick={() => setParams({ resolved: '1' }, { replace: true })}
          >
            Resolved
          </Button>
        </div>
      </div>
      {list.isPending ? (
        <PageSpinner />
      ) : list.isError ? (
        <p role="alert" className="text-danger">
          {errorMessage(list.error)}
        </p>
      ) : list.data.items.length === 0 ? (
        <p className="py-8 text-center text-muted-fg">
          {resolved ? 'No resolved alerts.' : 'No open alerts. 🎉'}
        </p>
      ) : (
        <>
          <ul
            className="divide-y divide-border rounded-lg border border-border"
            aria-label="Alerts"
          >
            {list.data.items.map((a) => (
              <li key={a.id} className="flex flex-wrap items-center gap-3 p-3 text-sm">
                <div className="min-w-[14rem] flex-1">
                  <p>
                    <Link
                      to={`/users/${a.submitter.username}`}
                      className="font-medium hover:text-primary"
                    >
                      {a.submitter.username}
                    </Link>{' '}
                    ({a.submitterTeam.name}) submitted the flag of{' '}
                    <span className="font-medium">{a.ownerTeam.name}</span> on{' '}
                    <span className="font-medium">{a.challenge.title}</span>
                  </p>
                  <p className="text-xs text-muted-fg">
                    {new Date(a.createdAt).toLocaleString()}
                    {a.resolvedAt && ` · resolved ${new Date(a.resolvedAt).toLocaleString()}`}
                  </p>
                </div>
                {!a.resolvedAt && (
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => resolve.mutate(a.id)}
                    disabled={resolve.isPending}
                  >
                    <Check className="h-4 w-4" aria-hidden /> Resolve
                  </Button>
                )}
              </li>
            ))}
          </ul>
          <Pager page={page} total={list.data.total} pageSize={ADMIN_PAGE_SIZE} onPage={setPage} />
        </>
      )}
    </div>
  );
}
