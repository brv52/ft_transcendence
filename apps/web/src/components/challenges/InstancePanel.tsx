import type { InstanceView } from '@flaghub/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { ExternalLink, Play, RotateCcw, Square, TimerReset } from 'lucide-react';
import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { CopyButton } from '@/components/CopyButton';
import { ConfirmDialog } from '@/components/ui/alert-dialog';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Spinner } from '@/components/ui/spinner';
import { api, errorMessage } from '@/lib/api';
import { qk, useInstance } from '@/lib/queries';
import { formatDuration, useNow } from '@/lib/time';

type Action = 'start' | 'stop' | 'extend' | 'restart';

const REQUESTS: Record<Action, (id: string) => Promise<InstanceView>> = {
  start: (id) => api.post(`/challenges/${id}/instance`),
  stop: (id) => api.delete(`/challenges/${id}/instance`),
  extend: (id) => api.post(`/challenges/${id}/instance/extend`),
  restart: (id) => api.post(`/challenges/${id}/instance/restart`),
};

const STATUS_BADGE = {
  STARTING: { label: 'Starting', variant: 'warning' },
  RUNNING: { label: 'Running', variant: 'primary' },
  STOPPING: { label: 'Stopping', variant: 'outline' },
} as const;

/**
 * Per-team challenge instance (§13): start/stop/extend/restart, live status (the socket's
 * `instance:status` invalidates ['instances']), countdown and connection info.
 */
export function InstancePanel({ challengeId, inTeam }: { challengeId: string; inTeam: boolean }) {
  const qc = useQueryClient();
  const q = useInstance(challengeId, inTeam);
  const now = useNow();
  const [confirmStop, setConfirmStop] = useState(false);
  const run = useMutation({
    mutationFn: (a: Action) => REQUESTS[a](challengeId),
    onSuccess: (view, a) => {
      qc.setQueryData(qk.instance(challengeId), view);
      if (a === 'extend')
        toast.success(`Extended until ${new Date(view.expiresAt).toLocaleTimeString()}`);
    },
    onError: (err) => toast.error(errorMessage(err)),
  });

  const i = q.data;
  const live = i && i.status in STATUS_BADGE ? i : null;
  const remaining = live ? Date.parse(live.expiresAt) - now : 0;
  const expired = live?.status === 'RUNNING' && remaining <= 0;
  // The orchestrator stops it shortly; refetch so the panel follows without waiting for the event.
  useEffect(() => {
    if (expired) void qc.invalidateQueries({ queryKey: qk.instance(challengeId) });
  }, [expired, qc, challengeId]);

  const busy = run.isPending;
  let body: React.ReactNode;
  if (!inTeam) {
    body = <p className="text-sm text-muted-fg">Join a team to start an instance.</p>;
  } else if (q.isPending) {
    body = <Spinner label="Loading instance" />;
  } else if (q.isError) {
    body = <p className="text-sm text-danger">{errorMessage(q.error)}</p>;
  } else if (!live) {
    body = (
      <div className="space-y-2">
        {i?.status === 'FAILED' && (
          <p role="alert" className="text-sm text-danger">
            The last start failed{i.error ? `: ${i.error}` : '.'}
          </p>
        )}
        <Button onClick={() => run.mutate('start')} disabled={busy}>
          <Play className="h-4 w-4" aria-hidden /> Start instance
        </Button>
      </div>
    );
  } else {
    body = (
      <div className="space-y-3">
        {live.status === 'STARTING' && (
          <p className="flex items-center gap-2 text-sm text-muted-fg">
            <Spinner label="Please wait" className="h-4 w-4" /> Starting your instance…
          </p>
        )}
        {live.status === 'STOPPING' && <p className="text-sm text-muted-fg">Stopping…</p>}
        {live.status === 'RUNNING' && live.endpoints.length > 0 && (
          <ul className="space-y-2">
            {live.endpoints.map((e) => (
              <li key={`${e.hostName}:${e.port}`} className="space-y-1">
                {(live.kind === 'LAB' || live.endpoints.length > 1) && (
                  <div className="flex items-center gap-2 text-xs text-muted-fg">
                    <span className="font-medium text-fg">{e.hostName}</span>
                    <span>{e.label}</span>
                  </div>
                )}
                <div className="flex items-center gap-2">
                  <code className="min-w-0 flex-1 truncate rounded-md bg-muted px-3 py-2 font-mono text-sm">
                    {e.connection}
                  </code>
                  <CopyButton
                    text={e.connection}
                    label={
                      live.endpoints.length === 1
                        ? 'Copy connection'
                        : `Copy ${e.hostName} connection`
                    }
                  />
                  {e.protocol === 'http' && (
                    <Button variant="outline" size="icon" asChild>
                      <a
                        href={`http://${e.host}:${e.port}`}
                        target="_blank"
                        rel="noopener noreferrer"
                        aria-label={
                          live.endpoints.length === 1 ? 'Open instance' : `Open ${e.hostName}`
                        }
                      >
                        <ExternalLink className="h-4 w-4" aria-hidden />
                      </a>
                    </Button>
                  )}
                </div>
              </li>
            ))}
          </ul>
        )}
        {live.status === 'RUNNING' && (
          <p className="text-sm">
            {expired ? (
              'Expired — stopping…'
            ) : (
              <>
                Expires in <span className="font-mono">{formatDuration(remaining)}</span>
              </>
            )}
          </p>
        )}
        {live.status !== 'STOPPING' && (
          <div className="flex flex-wrap gap-2">
            {live.status === 'RUNNING' && (
              <>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => run.mutate('extend')}
                  disabled={busy}
                >
                  <TimerReset className="h-4 w-4" aria-hidden /> Extend
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => run.mutate('restart')}
                  disabled={busy}
                >
                  <RotateCcw className="h-4 w-4" aria-hidden /> Restart
                </Button>
              </>
            )}
            <Button size="sm" variant="danger" onClick={() => setConfirmStop(true)} disabled={busy}>
              <Square className="h-4 w-4" aria-hidden /> Stop
            </Button>
          </div>
        )}
      </div>
    );
  }

  return (
    <section
      aria-labelledby="instance-heading"
      className="space-y-2 rounded-md border border-border p-3"
    >
      <div className="flex items-center justify-between">
        <h3 id="instance-heading" className="text-sm font-semibold">
          Instance
        </h3>
        {live && (
          <Badge variant={STATUS_BADGE[live.status as keyof typeof STATUS_BADGE].variant}>
            {STATUS_BADGE[live.status as keyof typeof STATUS_BADGE].label}
          </Badge>
        )}
      </div>
      <div aria-live="polite">{body}</div>
      <ConfirmDialog
        open={confirmStop}
        onOpenChange={setConfirmStop}
        title="Stop the instance?"
        description="Its state is lost; you can start a fresh one afterwards."
        confirmLabel="Stop"
        danger
        onConfirm={() => run.mutate('stop')}
      />
    </section>
  );
}
