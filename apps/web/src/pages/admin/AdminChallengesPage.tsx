import type { ImportReport } from '@flaghub/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { RefreshCw } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { toast } from 'sonner';
import { StateActions } from '@/components/author/StateActions';
import { StateBadge } from '@/components/author/StateBadge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { PageSpinner } from '@/components/ui/spinner';
import { api, errorMessage } from '@/lib/api';
import { qk, useAuthorChallenges } from '@/lib/queries';

function Report({ r }: { r: ImportReport }) {
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">Import report</CardTitle>
      </CardHeader>
      <CardContent className="space-y-1 text-sm" aria-label="Import report">
        <p>
          {r.created.length} created · {r.updated.length} updated · {r.skipped.length} skipped ·{' '}
          {r.errors.length} errors
        </p>
        {r.errors.length > 0 && (
          <ul className="space-y-1 text-danger">
            {r.errors.map((e) => (
              <li key={e.slug}>
                <span className="font-mono">{e.slug}</span>: {e.message}
              </li>
            ))}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}

/** `/admin/challenges`: review queue first, then everything; re-import from the challenges folder. */
export function AdminChallengesPage() {
  const qc = useQueryClient();
  const list = useAuthorChallenges();
  const [report, setReport] = useState<ImportReport | null>(null);
  const importAll = useMutation({
    mutationFn: () => api.post<ImportReport>('/admin/challenges/import'),
    onSuccess: (r) => {
      setReport(r);
      toast.success('Challenges re-imported');
      void qc.invalidateQueries({ queryKey: ['author'] });
      void qc.invalidateQueries({ queryKey: qk.challenges });
    },
    onError: (err) => toast.error(errorMessage(err)),
  });
  const review = list.data?.filter((c) => c.state === 'REVIEW') ?? [];
  const others = list.data?.filter((c) => c.state !== 'REVIEW') ?? [];
  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl font-bold">Challenges</h1>
        <div className="flex gap-2">
          <Button
            variant="outline"
            onClick={() => importAll.mutate()}
            disabled={importAll.isPending}
          >
            <RefreshCw className="h-4 w-4" aria-hidden /> Re-import from disk
          </Button>
          <Button asChild>
            <Link to="/author/challenges/new">New challenge</Link>
          </Button>
        </div>
      </div>
      {report && <Report r={report} />}
      {list.isPending ? (
        <PageSpinner />
      ) : list.isError ? (
        <p role="alert" className="text-danger">
          {errorMessage(list.error)}
        </p>
      ) : (
        <>
          <section aria-labelledby="review-h" className="space-y-2">
            <h2 id="review-h" className="text-lg font-semibold">
              Awaiting review ({review.length})
            </h2>
            {review.length === 0 ? (
              <p className="text-sm text-muted-fg">Nothing to review.</p>
            ) : (
              <ul className="space-y-2" aria-label="Review queue">
                {review.map((c) => (
                  <li
                    key={c.id}
                    className="flex flex-wrap items-center gap-3 rounded-lg border border-warning/40 p-3 text-sm"
                  >
                    <div className="min-w-0 flex-1">
                      <Link
                        to={`/author/challenges/${c.id}`}
                        className="font-medium hover:text-primary"
                      >
                        {c.title}
                      </Link>
                      <p className="text-xs text-muted-fg">
                        {c.category.name} · {c.flagType.toLowerCase()} flag ·{' '}
                        {c.instanceType === 'NONE' ? 'no instance' : c.instanceType}
                        {c.author ? ` · by ${c.author.username}` : ''}
                      </p>
                    </div>
                    <StateActions challenge={c} />
                  </li>
                ))}
              </ul>
            )}
          </section>
          <section aria-labelledby="all-h" className="space-y-2">
            <h2 id="all-h" className="text-lg font-semibold">
              All other challenges ({others.length})
            </h2>
            <ul
              className="divide-y divide-border rounded-lg border border-border"
              aria-label="Other challenges"
            >
              {others.map((c) => (
                <li key={c.id} className="flex flex-wrap items-center gap-3 p-3 text-sm">
                  <Link
                    to={`/author/challenges/${c.id}`}
                    className="min-w-0 flex-1 font-medium hover:text-primary"
                  >
                    {c.title}
                  </Link>
                  <StateBadge state={c.state} />
                </li>
              ))}
            </ul>
          </section>
        </>
      )}
    </div>
  );
}
