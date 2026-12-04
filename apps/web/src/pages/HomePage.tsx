import type { CtfStatus } from '@flaghub/shared';
import { Flag, Megaphone, Trophy, Users } from 'lucide-react';
import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Spinner } from '@/components/ui/spinner';
import { useAuth } from '@/lib/auth';
import { countdownTarget } from '@/lib/ctf';
import { useAnnouncements, useCtfStatus, useScoreboard } from '@/lib/queries';
import { formatDuration, useNow } from '@/lib/time';

const PHASE_TEXT: Record<CtfStatus['phase'], string> = {
  NOT_STARTED: 'Not started',
  RUNNING: 'Live',
  ENDED: 'Finished',
};

export function HomePage() {
  const { status } = useAuth();
  const ctf = useCtfStatus();
  const board = useScoreboard();
  const now = useNow();
  const target = ctf.data ? countdownTarget(ctf.data) : null;
  const top = (board.data ?? []).slice(0, 3);

  return (
    <div className="flex flex-col gap-10">
      <section className="flex flex-col items-center gap-6 py-10 text-center">
        <p className="font-mono text-sm text-primary">$ ./capture --the-flag</p>
        <h1 className="font-mono text-4xl font-bold tracking-tight sm:text-5xl">
          {ctf.isLoading ? <Spinner /> : (ctf.data?.name ?? 'FlagHub CTF')}
        </h1>
        {ctf.data && (
          <div className="flex flex-col items-center gap-2">
            <span className="rounded-full border border-primary/40 px-3 py-1 font-mono text-xs uppercase text-primary">
              {PHASE_TEXT[ctf.data.phase]}
              {ctf.data.frozen ? ' · scoreboard frozen' : ''}
            </span>
            {target && (
              <p className="font-mono text-2xl" aria-live="off">
                <span className="text-muted-fg">{target.label} </span>
                <time dateTime={new Date(target.at).toISOString()}>
                  {formatDuration(target.at - now)}
                </time>
              </p>
            )}
          </div>
        )}
        <p className="max-w-xl text-muted-fg">
          Team up, spin up your own vulnerable instances and race for first blood on web, crypto,
          pwn and forensics challenges.
        </p>
        <div className="flex gap-3">
          {status === 'authenticated' ? (
            <Button asChild size="lg">
              <Link to="/challenges">Go to challenges</Link>
            </Button>
          ) : (
            <>
              <Button asChild size="lg">
                <Link to="/register">Join the CTF</Link>
              </Button>
              <Button asChild size="lg" variant="outline">
                <Link to="/scoreboard">View scoreboard</Link>
              </Button>
            </>
          )}
        </div>
      </section>

      <section aria-label="Statistics" className="grid gap-4 sm:grid-cols-3">
        <Stat
          icon={<Users className="h-5 w-5" aria-hidden />}
          label="Teams"
          value={board.data?.length}
        />
        <Stat
          icon={<Flag className="h-5 w-5" aria-hidden />}
          label="Solves"
          value={board.data?.reduce((n, r) => n + r.solves, 0)}
        />
        <Card>
          <CardContent className="flex flex-col gap-2 p-6">
            <span className="flex items-center gap-2 text-sm text-muted-fg">
              <Trophy className="h-5 w-5" aria-hidden /> Top teams
            </span>
            {top.length === 0 ? (
              <span className="text-sm text-muted-fg">No scores yet.</span>
            ) : (
              <ol className="font-mono text-sm">
                {top.map((r) => (
                  <li key={r.team.id} className="flex justify-between">
                    <span>
                      {r.rank}. {r.team.name}
                    </span>
                    <span className="text-primary">{r.score}</span>
                  </li>
                ))}
              </ol>
            )}
          </CardContent>
        </Card>
      </section>
      <Announcements />
    </div>
  );
}

function Announcements() {
  const q = useAnnouncements();
  const items = q.data?.slice(0, 3) ?? [];
  if (items.length === 0) return null;
  return (
    <section aria-labelledby="home-ann" className="space-y-3">
      <h2 id="home-ann" className="flex items-center gap-2 text-lg font-semibold">
        <Megaphone className="h-5 w-5 text-primary" aria-hidden /> Announcements
      </h2>
      <ul className="space-y-2">
        {items.map((a) => (
          <li key={a.id} className="rounded-lg border border-border bg-card p-4">
            <p className="font-medium">{a.title}</p>
            <p className="whitespace-pre-line text-sm text-muted-fg">{a.body}</p>
            <time dateTime={a.createdAt} className="text-xs text-muted-fg">
              {new Date(a.createdAt).toLocaleString()}
            </time>
          </li>
        ))}
      </ul>
    </section>
  );
}

function Stat({
  icon,
  label,
  value,
}: {
  icon: ReactNode;
  label: string;
  value: number | undefined;
}) {
  return (
    <Card>
      <CardContent className="flex flex-col gap-2 p-6">
        <span className="flex items-center gap-2 text-sm text-muted-fg">
          {icon} {label}
        </span>
        <span className="font-mono text-3xl font-bold">{value ?? '—'}</span>
      </CardContent>
    </Card>
  );
}
