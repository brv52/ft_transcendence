import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Square } from 'lucide-react';
import { useSearchParams } from 'react-router-dom';
import { toast } from 'sonner';
import { Pager } from '@/components/Pager';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Label } from '@/components/ui/label';
import { PageSpinner } from '@/components/ui/spinner';
import { ADMIN_PAGE_SIZE, useAdminInstances } from '@/lib/admin-queries';
import { api, errorMessage } from '@/lib/api';
import { useUrlPage } from '@/lib/paging';

const ACTIVE = ['STARTING', 'RUNNING', 'STOPPING'];

/** `/admin/instances`: running containers (live via `admin:instance`), with a kill switch. */
export function AdminInstancesPage() {
  const qc = useQueryClient();
  const [params, setParams] = useSearchParams();
  const [page, setPage] = useUrlPage();
  const active = params.get('all') !== '1';
  const list = useAdminInstances({ page, active });
  const kill = useMutation({
    mutationFn: (id: string) => api.delete(`/admin/instances/${id}`),
    onSuccess: () => {
      toast.success('Instance stopped');
      void qc.invalidateQueries({ queryKey: ['admin'] });
    },
    onError: (err) => toast.error(errorMessage(err)),
  });
  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl font-bold">Instances</h1>
        <div className="flex items-center gap-2">
          <Checkbox
            id="only-active"
            checked={active}
            onCheckedChange={(v) => setParams(v === true ? {} : { all: '1' }, { replace: true })}
          />
          <Label htmlFor="only-active">Active only</Label>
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
          {active ? 'No active instances.' : 'No instances yet.'}
        </p>
      ) : (
        <>
          <ul
            className="divide-y divide-border rounded-lg border border-border"
            aria-label="Instances"
          >
            {list.data.items.map((i) => (
              <li key={i.id} className="flex flex-wrap items-center gap-3 p-3 text-sm">
                <div className="min-w-[12rem] flex-1">
                  <p className="font-medium">{i.challengeTitle}</p>
                  <p className="text-xs text-muted-fg">
                    {i.team.name} · started by {i.startedBy.username} ·{' '}
                    {new Date(i.createdAt).toLocaleString()}
                  </p>
                  {i.error && <p className="text-xs text-danger">{i.error}</p>}
                </div>
                {i.connection && <code className="text-xs">{i.connection}</code>}
                <Badge
                  variant={
                    i.status === 'RUNNING'
                      ? 'primary'
                      : i.status === 'FAILED'
                        ? 'danger'
                        : 'outline'
                  }
                >
                  {i.status.toLowerCase()}
                </Badge>
                {ACTIVE.includes(i.status) && (
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => kill.mutate(i.id)}
                    disabled={kill.isPending}
                    aria-label={`Stop ${i.challengeTitle} for ${i.team.name}`}
                  >
                    <Square className="h-4 w-4" aria-hidden /> Stop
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
