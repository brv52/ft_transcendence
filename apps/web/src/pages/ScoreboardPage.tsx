import type { ScoreRow } from '@flaghub/shared';
import { Snowflake } from 'lucide-react';
import { useEffect } from 'react';
import { Link } from 'react-router-dom';
import { FirstBloodTicker } from '@/components/scoreboard/FirstBloodTicker';
import { ScoreChart } from '@/components/scoreboard/ScoreChart';
import { Badge } from '@/components/ui/badge';
import { PageSpinner } from '@/components/ui/spinner';
import { errorMessage } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { useCtfStatus, useScoreboard, useScoreGraph } from '@/lib/queries';
import { useSocket } from '@/lib/socket';
import { cn } from '@/lib/utils';

const when = (iso: string | null) => (iso ? new Date(iso).toLocaleString() : '—');

/** Joins the `scoreboard` room while mounted, again after every reconnect (rooms are per socket). */
function useScoreboardRoom() {
  const { socket } = useSocket();
  useEffect(() => {
    const join = () => socket.emit('scoreboard:subscribe', {});
    if (socket.connected) join();
    socket.on('connect', join);
    return () => {
      socket.off('connect', join);
      if (socket.connected) socket.emit('scoreboard:unsubscribe', {});
    };
  }, [socket]);
}

function TeamLink({ row }: { row: ScoreRow }) {
  return (
    <Link to={`/teams/${row.team.slug}`} className="font-medium hover:text-primary">
      {row.team.name}
    </Link>
  );
}

export function ScoreboardPage() {
  useScoreboardRoom();
  const { me } = useAuth();
  const ctf = useCtfStatus();
  const board = useScoreboard();
  const graph = useScoreGraph(10);
  const myTeam = me?.team?.id;
  const ended =
    ctf.data?.phase === 'ENDED' && ctf.data.endsAt ? Date.parse(ctf.data.endsAt) : undefined;
  const endAt =
    ctf.data?.frozen && ctf.data.freezeAt ? Date.parse(ctf.data.freezeAt) : (ended ?? Date.now());

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center gap-3">
        <h1 className="text-2xl font-bold">Scoreboard</h1>
        {ctf.data?.frozen && (
          <Badge variant="warning">
            <Snowflake className="h-3.5 w-3.5" aria-hidden /> Frozen
            {ctf.data.freezeAt ? ` since ${new Date(ctf.data.freezeAt).toLocaleString()}` : ''}
          </Badge>
        )}
      </div>

      <div className="grid gap-6 lg:grid-cols-[1fr_20rem]">
        <section
          aria-labelledby="chart-heading"
          className="rounded-lg border border-border bg-card p-4"
        >
          <h2 id="chart-heading" className="mb-2 text-sm font-semibold">
            Top 10
          </h2>
          {graph.isPending ? (
            <PageSpinner />
          ) : graph.isError ? (
            <p className="text-sm text-danger">{errorMessage(graph.error)}</p>
          ) : (
            <ScoreChart series={graph.data} endAt={endAt} />
          )}
        </section>
        <FirstBloodTicker />
      </div>

      <section aria-labelledby="table-heading">
        <h2 id="table-heading" className="sr-only">
          All teams
        </h2>
        {board.isPending ? (
          <PageSpinner />
        ) : board.isError ? (
          <p role="alert" className="text-danger">
            {errorMessage(board.error)}
          </p>
        ) : board.data.length === 0 ? (
          <p className="py-8 text-center text-muted-fg">No teams yet.</p>
        ) : (
          <>
            <table className="hidden w-full text-sm md:table">
              <thead className="border-b border-border text-left text-muted-fg">
                <tr>
                  <th scope="col" className="w-16 py-2 pr-2">
                    Rank
                  </th>
                  <th scope="col" className="py-2 pr-2">
                    Team
                  </th>
                  <th scope="col" className="py-2 pr-2 text-right">
                    Solves
                  </th>
                  <th scope="col" className="py-2 pr-2 text-right">
                    Score
                  </th>
                  <th scope="col" className="py-2 text-right">
                    Last solve
                  </th>
                </tr>
              </thead>
              <tbody>
                {board.data.map((r) => (
                  <tr
                    key={r.team.id}
                    className={cn(
                      'border-b border-border/60',
                      r.team.id === myTeam && 'bg-primary/10',
                    )}
                    aria-current={r.team.id === myTeam ? 'true' : undefined}
                  >
                    <td className="py-2 pr-2 font-mono">{r.rank}</td>
                    <td className="py-2 pr-2">
                      <TeamLink row={r} />
                    </td>
                    <td className="py-2 pr-2 text-right font-mono">{r.solves}</td>
                    <td className="py-2 pr-2 text-right font-mono font-semibold">{r.score}</td>
                    <td className="py-2 text-right text-muted-fg">{when(r.lastSolveAt)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <ol className="space-y-2 md:hidden" aria-label="Teams">
              {board.data.map((r) => (
                <li
                  key={r.team.id}
                  className={cn(
                    'flex items-center gap-3 rounded-lg border border-border p-3',
                    r.team.id === myTeam && 'border-primary/50 bg-primary/10',
                  )}
                >
                  <span className="w-8 font-mono text-lg">{r.rank}</span>
                  <div className="min-w-0 flex-1">
                    <TeamLink row={r} />
                    <p className="text-xs text-muted-fg">
                      {r.solves} solves · last {when(r.lastSolveAt)}
                    </p>
                  </div>
                  <span className="font-mono font-semibold">{r.score}</span>
                </li>
              ))}
            </ol>
          </>
        )}
      </section>
    </div>
  );
}
