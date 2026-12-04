import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Pager } from '@/components/Pager';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { PageSpinner } from '@/components/ui/spinner';
import { ADMIN_PAGE_SIZE, useAuditLogs } from '@/lib/admin-queries';
import { errorMessage } from '@/lib/api';
import { useUrlPage } from '@/lib/paging';

/** `/admin/audit`: append-only log of sensitive actions, newest first. */
export function AdminAuditPage() {
  const [params, setParams] = useSearchParams();
  const [page, setPage] = useUrlPage();
  const action = params.get('action') ?? '';
  const [term, setTerm] = useState(action);
  useEffect(() => {
    const v = term.trim().toUpperCase();
    if (v === action) return;
    const t = setTimeout(() => setParams(v ? { action: v } : {}, { replace: true }), 300);
    return () => clearTimeout(t);
  }, [term, action, setParams]);
  const list = useAuditLogs({ page, action });
  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <h1 className="text-2xl font-bold">Audit log</h1>
        <div className="grid gap-1">
          <Label htmlFor="audit-action">Action</Label>
          <Input
            id="audit-action"
            value={term}
            onChange={(e) => setTerm(e.target.value)}
            placeholder="e.g. USER_BAN"
            className="w-56 font-mono uppercase"
          />
        </div>
      </div>
      {list.isPending ? (
        <PageSpinner />
      ) : list.isError ? (
        <p role="alert" className="text-danger">
          {errorMessage(list.error)}
        </p>
      ) : list.data.items.length === 0 ? (
        <p className="py-8 text-center text-muted-fg">No entries.</p>
      ) : (
        <>
          <ul
            className="divide-y divide-border rounded-lg border border-border"
            aria-label="Audit entries"
          >
            {list.data.items.map((e) => (
              <li key={e.id} className="space-y-1 p-3 text-sm">
                <p className="flex flex-wrap items-center gap-x-3">
                  <span className="font-mono font-medium">{e.action}</span>
                  <span className="text-muted-fg">by {e.actor?.username ?? 'system'}</span>
                  {e.targetType && (
                    <span className="text-xs text-muted-fg">
                      {e.targetType} <code>{e.targetId?.slice(0, 8)}</code>
                    </span>
                  )}
                  <time dateTime={e.createdAt} className="ml-auto text-xs text-muted-fg">
                    {new Date(e.createdAt).toLocaleString()}
                  </time>
                </p>
                {e.meta !== null && e.meta !== undefined && (
                  <details>
                    <summary className="cursor-pointer text-xs text-muted-fg">
                      Details{e.ip ? ` · ${e.ip}` : ''}
                    </summary>
                    <pre className="mt-1 overflow-x-auto rounded bg-muted p-2 text-xs">
                      {JSON.stringify(e.meta, null, 2)}
                    </pre>
                  </details>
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
