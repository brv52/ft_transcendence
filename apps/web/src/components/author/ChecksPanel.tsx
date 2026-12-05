import type { ChallengeCheckView, CheckStatus } from '@flaghub/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { FlaskConical, PlayCircle } from 'lucide-react';
import { toast } from 'sonner';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Spinner } from '@/components/ui/spinner';
import { api, errorMessage } from '@/lib/api';
import { qk, useAuthorChecks } from '@/lib/queries';

const STATUS: Record<CheckStatus, { label: string; variant: 'warning' | 'primary' | 'danger' }> = {
  RUNNING: { label: 'Running', variant: 'warning' },
  PASSED: { label: 'Passed', variant: 'primary' },
  FAILED: { label: 'Failed', variant: 'danger' },
  ERROR: { label: 'Error', variant: 'danger' },
};

/**
 * Author solvability checks (§B5.6): runs the challenge's `solve.py` against a throwaway deployment
 * and shows the verdict and captured output. Publishing is allowed without a passing check, but the
 * state action warns; this panel is where an author gets one green before publishing.
 */
export function ChecksPanel({
  challengeId,
  hasChecker,
  disabled,
}: {
  challengeId: string;
  hasChecker: boolean;
  disabled: boolean;
}) {
  const qc = useQueryClient();
  const q = useAuthorChecks(challengeId);
  const run = useMutation({
    mutationFn: () => api.post<ChallengeCheckView>(`/author/challenges/${challengeId}/check`),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: qk.authorChecks(challengeId) });
      toast.success('Check queued — it runs against a fresh deployment.');
    },
    onError: (err) => toast.error(errorMessage(err)),
  });

  const checks = q.data ?? [];
  return (
    <section
      aria-label="Solvability checks"
      className="space-y-3 rounded-lg border border-border p-4"
    >
      <div className="flex items-center justify-between gap-2">
        <h2 className="flex items-center gap-2 text-sm font-semibold">
          <FlaskConical className="h-4 w-4" aria-hidden /> Solvability checks
        </h2>
        <Button
          size="sm"
          onClick={() => run.mutate()}
          disabled={disabled || !hasChecker || run.isPending}
        >
          <PlayCircle className="h-4 w-4" aria-hidden /> Run check
        </Button>
      </div>

      {!hasChecker && (
        <p className="rounded-md border border-warning/40 bg-warning/10 p-2 text-sm text-warning">
          No <code>solve.py</code> in this challenge's directory, so it cannot be checked
          automatically. Publishing stays allowed but unverified.
        </p>
      )}

      {q.isPending ? (
        <Spinner label="Loading checks" />
      ) : q.isError ? (
        <p className="text-sm text-danger">{errorMessage(q.error)}</p>
      ) : checks.length === 0 ? (
        <p className="text-sm text-muted-fg">No checks run yet.</p>
      ) : (
        <ul className="space-y-2">
          {checks.slice(0, 5).map((c) => (
            <li key={c.id} className="rounded-md border border-border p-2 text-sm">
              <div className="flex flex-wrap items-center gap-2">
                <Badge variant={STATUS[c.status].variant}>{STATUS[c.status].label}</Badge>
                <span className="text-xs text-muted-fg">
                  {new Date(c.createdAt).toLocaleString()}
                </span>
                {c.durationMs !== null && (
                  <span className="text-xs text-muted-fg">{(c.durationMs / 1000).toFixed(1)}s</span>
                )}
                {c.exitCode !== null && (
                  <span className="text-xs text-muted-fg">exit {c.exitCode}</span>
                )}
                {c.requestedBy && (
                  <span className="text-xs text-muted-fg">by {c.requestedBy.username}</span>
                )}
              </div>
              {c.output && (
                <pre className="mt-2 max-h-48 overflow-auto rounded bg-muted p-2 font-mono text-xs">
                  {c.output}
                </pre>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
