import type { AttackboxView, TerminalTicketView } from '@flaghub/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { ExternalLink, Play, RotateCw, TerminalSquare } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Spinner } from '@/components/ui/spinner';
import { api, errorMessage } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { qk, useAttackbox, useMeta } from '@/lib/queries';
import { formatDuration, useNow } from '@/lib/time';

/**
 * `/terminal` (§B5, P11.5): the full-page web terminal for the team's attackbox. The ttyd page is
 * served by the terminal gateway at `/terminal/<box>/` (same origin, so it may be framed by
 * FlagHub). This page exchanges a single-use ticket for that URL and loads it in an iframe;
 * "Reconnect" fetches a fresh ticket, and the box can also be popped out into its own tab.
 */
export function TerminalPage() {
  const { me } = useAuth();
  const inTeam = !!me?.team;
  const meta = useMeta();
  const qc = useQueryClient();
  const q = useAttackbox(inTeam && meta.data?.attackbox.enabled !== false);
  const now = useNow();
  const [src, setSrc] = useState<string | null>(null);
  const requestedFor = useRef<string | null>(null);

  const box = q.data;
  const running = box?.status === 'RUNNING' ? box : null;

  const start = useMutation({
    mutationFn: () => api.post<AttackboxView>('/attackbox'),
    onSuccess: (view) => qc.setQueryData(qk.attackbox, view),
    onError: (err) => toast.error(errorMessage(err)),
  });

  const connect = useMutation({
    mutationFn: () => api.post<TerminalTicketView>('/attackbox/ticket'),
    onSuccess: ({ url }) => setSrc(url),
    onError: (err) => toast.error(errorMessage(err)),
  });

  // Auto-connect once per running box: the iframe keeps its own session afterwards, so a re-render
  // must not spend a second ticket.
  const connectMutate = connect.mutate;
  const autoConnect = useCallback(() => {
    if (running && requestedFor.current !== running.id) {
      requestedFor.current = running.id;
      connectMutate();
    }
  }, [running, connectMutate]);
  useEffect(() => autoConnect(), [autoConnect]);

  const reconnect = () => {
    if (!running) return;
    requestedFor.current = running.id;
    setSrc(null);
    connect.mutate();
  };

  const popOut = useMutation({
    mutationFn: () => api.post<TerminalTicketView>('/attackbox/ticket'),
    onSuccess: ({ url }) => window.open(url, '_blank', 'noopener,noreferrer'),
    onError: (err) => toast.error(errorMessage(err)),
  });

  let body: React.ReactNode;
  if (!inTeam) {
    body = (
      <Notice>
        <Link to="/team" className="font-medium text-primary underline">
          Join or create a team
        </Link>{' '}
        to launch an attackbox and open its terminal.
      </Notice>
    );
  } else if (meta.data?.attackbox.enabled === false) {
    body = <Notice>The attackbox is disabled on this platform.</Notice>;
  } else if (q.isPending) {
    body = <Spinner label="Loading terminal" />;
  } else if (!running) {
    const starting = box?.status === 'STARTING';
    body = (
      <Notice>
        {box?.status === 'FAILED' && box.error && (
          <span className="mb-2 block text-danger">The last start failed: {box.error}</span>
        )}
        {starting ? 'Your attackbox is starting…' : 'No attackbox is running.'}
        {!starting && (
          <div className="mt-3">
            <Button onClick={() => start.mutate()} disabled={start.isPending}>
              <Play className="h-4 w-4" aria-hidden /> Launch attackbox
            </Button>
          </div>
        )}
      </Notice>
    );
  } else {
    const remaining = Math.max(0, Date.parse(running.expiresAt) - now);
    body = (
      <div className="flex min-h-0 flex-1 flex-col gap-3">
        <div className="flex flex-wrap items-center gap-3 text-sm">
          <span className="text-muted-fg">
            Expires in <span className="font-mono">{formatDuration(remaining)}</span>
          </span>
          <div className="ml-auto flex gap-2">
            <Button size="sm" variant="outline" onClick={reconnect} disabled={connect.isPending}>
              <RotateCw className="h-4 w-4" aria-hidden /> Reconnect
            </Button>
            <Button
              size="sm"
              variant="outline"
              onClick={() => popOut.mutate()}
              disabled={popOut.isPending}
            >
              <ExternalLink className="h-4 w-4" aria-hidden /> New tab
            </Button>
          </div>
        </div>
        <div className="min-h-0 flex-1 overflow-hidden rounded-md border border-border bg-black">
          {src ? (
            <iframe
              title="Attackbox terminal"
              src={src}
              className="h-full w-full"
              // ttyd needs the keyboard and clipboard; it is same-origin content through the WAF.
              allow="clipboard-read; clipboard-write"
            />
          ) : (
            <div className="flex h-full items-center justify-center">
              <Spinner label="Connecting" />
            </div>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="flex h-[calc(100vh-10rem)] flex-col gap-4">
      <div className="flex items-center gap-2">
        <TerminalSquare className="h-5 w-5" aria-hidden />
        <h1 className="text-2xl font-bold">Terminal</h1>
      </div>
      {body}
    </div>
  );
}

function Notice({ children }: { children: React.ReactNode }) {
  return (
    <div className="rounded-md border border-border bg-surface p-4 text-sm text-muted-fg">
      {children}
    </div>
  );
}
