import type { AttackboxView, TerminalTicketView } from '@flaghub/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Play, Square, TerminalSquare, TimerReset } from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';
import { ConfirmDialog } from '@/components/ui/alert-dialog';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Spinner } from '@/components/ui/spinner';
import { api, errorMessage } from '@/lib/api';
import { qk, useAttackbox } from '@/lib/queries';
import { formatDuration, useNow } from '@/lib/time';

const STATUS_BADGE = {
  STARTING: { label: 'Starting', variant: 'warning' },
  RUNNING: { label: 'Running', variant: 'primary' },
  STOPPING: { label: 'Stopping', variant: 'outline' },
} as const;

type Live = AttackboxView & { status: keyof typeof STATUS_BADGE };

/**
 * The team's attackbox (§B5): one browser-based Linux box per team, shared across challenges. Start,
 * extend, stop; shows its address on each network it has joined; "Open terminal" exchanges a
 * single-use ticket for the gateway URL and opens the web terminal in a new tab.
 */
export function AttackboxPanel({ inTeam }: { inTeam: boolean }) {
  const qc = useQueryClient();
  const q = useAttackbox(inTeam);
  const now = useNow();
  const [confirmStop, setConfirmStop] = useState(false);

  const run = useMutation({
    mutationFn: (a: 'start' | 'extend' | 'stop') =>
      a === 'stop'
        ? api.delete<AttackboxView>('/attackbox')
        : api.post<AttackboxView>(a === 'start' ? '/attackbox' : '/attackbox/extend'),
    onSuccess: (view, a) => {
      qc.setQueryData(qk.attackbox, view);
      if (a === 'extend')
        toast.success(`Extended until ${new Date(view.expiresAt).toLocaleTimeString()}`);
    },
    onError: (err) => toast.error(errorMessage(err)),
  });

  const openTerminal = useMutation({
    mutationFn: () => api.post<TerminalTicketView>('/attackbox/ticket'),
    onSuccess: ({ url }) => {
      // The ticket is single-use and short-lived; open it immediately in a new tab.
      window.open(url, '_blank', 'noopener,noreferrer');
    },
    onError: (err) => toast.error(errorMessage(err)),
  });

  const b = q.data;
  const live = b && b.status in STATUS_BADGE ? (b as Live) : null;
  const remaining = live ? Date.parse(live.expiresAt) - now : 0;
  const busy = run.isPending;

  let body: React.ReactNode;
  if (!inTeam) {
    body = <p className="text-sm text-muted-fg">Join a team to launch an attackbox.</p>;
  } else if (q.isPending) {
    body = <Spinner label="Loading attackbox" />;
  } else if (q.isError) {
    body = <p className="text-sm text-danger">{errorMessage(q.error)}</p>;
  } else if (!live) {
    body = (
      <div className="space-y-2">
        {b?.status === 'FAILED' && (
          <p role="alert" className="text-sm text-danger">
            The last start failed{b.error ? `: ${b.error}` : '.'}
          </p>
        )}
        <p className="text-sm text-muted-fg">
          A Linux box with recon tools, reachable from your running instances. No internet access.
        </p>
        <Button onClick={() => run.mutate('start')} disabled={busy}>
          <Play className="h-4 w-4" aria-hidden /> Launch attackbox
        </Button>
      </div>
    );
  } else {
    body = (
      <div className="space-y-3">
        {live.status === 'STARTING' && (
          <p className="flex items-center gap-2 text-sm text-muted-fg">
            <Spinner label="Please wait" className="h-4 w-4" /> Starting your attackbox…
          </p>
        )}
        {live.status === 'STOPPING' && <p className="text-sm text-muted-fg">Stopping…</p>}
        {live.status === 'RUNNING' && (
          <>
            {live.ips.length > 0 && (
              <dl className="space-y-1 text-sm">
                {live.ips.map((ip) => (
                  <div key={ip.network} className="flex items-center justify-between gap-2">
                    <dt className="text-muted-fg">{ip.label}</dt>
                    <dd className="font-mono">{ip.ip}</dd>
                  </div>
                ))}
              </dl>
            )}
            <p className="text-sm">
              Expires in <span className="font-mono">{formatDuration(Math.max(0, remaining))}</span>
              {live.sessions > 0 && (
                <span className="text-muted-fg">
                  {' · '}
                  {live.sessions} open {live.sessions === 1 ? 'session' : 'sessions'}
                </span>
              )}
            </p>
            <Button onClick={() => openTerminal.mutate()} disabled={openTerminal.isPending}>
              <TerminalSquare className="h-4 w-4" aria-hidden /> Open terminal
            </Button>
          </>
        )}
        {live.status !== 'STOPPING' && live.status === 'RUNNING' && (
          <div className="flex flex-wrap gap-2">
            <Button
              size="sm"
              variant="outline"
              onClick={() => run.mutate('extend')}
              disabled={busy}
            >
              <TimerReset className="h-4 w-4" aria-hidden /> Extend
            </Button>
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
      aria-labelledby="attackbox-heading"
      className="space-y-2 rounded-md border border-border p-3"
    >
      <div className="flex items-center justify-between">
        <h3 id="attackbox-heading" className="flex items-center gap-2 text-sm font-semibold">
          <TerminalSquare className="h-4 w-4" aria-hidden /> Attackbox
        </h3>
        {live && (
          <Badge variant={STATUS_BADGE[live.status].variant}>
            {STATUS_BADGE[live.status].label}
          </Badge>
        )}
      </div>
      <div aria-live="polite">{body}</div>
      <ConfirmDialog
        open={confirmStop}
        onOpenChange={setConfirmStop}
        title="Stop the attackbox?"
        description="Any open terminals close and the box's state is lost."
        confirmLabel="Stop"
        danger
        onConfirm={() => run.mutate('stop')}
      />
    </section>
  );
}
