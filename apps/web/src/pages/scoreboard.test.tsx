import { screen, waitFor, within } from '@testing-library/react';
import type { ReactElement } from 'react';
import type * as Recharts from 'recharts';
import { describe, expect, it, vi } from 'vitest';
import { TEAM } from '@/test/fixtures';
import {
  apiError,
  ctfStatus,
  FakeSocket,
  mockApi,
  type MockRoute,
  renderApp,
  signedIn,
} from '@/test/utils';

// jsdom has no layout: give the chart a fixed size so Recharts renders its SVG.
vi.mock('recharts', async (orig) => {
  const mod = await orig<typeof Recharts>();
  const { cloneElement } = await import('react');
  return {
    ...mod,
    ResponsiveContainer: ({ children }: { children: ReactElement }) =>
      cloneElement(children, { width: 600, height: 300 } as never),
  };
});

const row = (rank: number, id: string, name: string, score: number) => ({
  rank,
  team: { id, name, slug: name, avatarUrl: null },
  score,
  solves: rank,
  lastSolveAt: rank === 1 ? '2026-01-01T10:00:00.000Z' : null,
});
const board = [row(1, 't-1', 'pwners', 500), row(2, 't-2', 'rev', 300)];
const graph = [
  {
    teamId: 't-1',
    name: 'pwners',
    points: [
      { t: '2026-01-01T09:00:00.000Z', score: 200 },
      { t: '2026-01-01T10:00:00.000Z', score: 500 },
    ],
  },
  { teamId: 't-2', name: 'rev', points: [{ t: '2026-01-01T09:30:00.000Z', score: 300 }] },
];

function setup(extra: MockRoute[] = [], socket = new FakeSocket()) {
  const m = mockApi([
    { path: '/scoreboard', body: board },
    { path: '/scoreboard/graph', body: graph },
    ...extra,
  ]);
  return { m, ...renderApp('/scoreboard', { socket }) };
}

describe('Scoreboard', () => {
  it('lists every team with rank, solves, score; highlights my team', async () => {
    setup(signedIn({ team: TEAM }));
    const table = await screen.findByRole('table');
    const rows = within(table).getAllByRole('row').slice(1);
    expect(
      rows.map((r) =>
        within(r)
          .getAllByRole('cell')
          .map((c) => c.textContent)
          .slice(0, 4),
      ),
    ).toEqual([
      ['1', 'pwners', '1', '500'],
      ['2', 'rev', '2', '300'],
    ]);
    await waitFor(() => expect(rows[0]).toHaveAttribute('aria-current', 'true'));
    expect(within(table).getAllByRole('link', { name: 'pwners' })[0]).toHaveAttribute(
      'href',
      '/teams/pwners',
    );
    // Mobile cards carry the same data.
    expect(
      within(screen.getByRole('list', { name: 'Teams' })).getAllByRole('listitem'),
    ).toHaveLength(2);
  });

  it('draws the top-10 chart with a legend', async () => {
    const { container } = setup();
    const legend = await screen.findByRole('list', { name: 'Legend' });
    expect(
      within(legend)
        .getAllByRole('listitem')
        .map((li) => li.textContent),
    ).toEqual(['pwners', 'rev']);
    expect(
      screen.getByRole('img', { name: 'Score over time for the top 2 teams' }),
    ).toBeInTheDocument();
    await waitFor(() => expect(container.querySelectorAll('.recharts-line').length).toBe(2));
  });

  it('empty boards and graphs say so; errors are shown', async () => {
    setup([
      { path: '/scoreboard', body: [] },
      { path: '/scoreboard/graph', body: [] },
    ]);
    expect(await screen.findByText('No teams yet.')).toBeInTheDocument();
    expect(screen.getByText('The chart appears after the first solve.')).toBeInTheDocument();
  });

  it('shows API errors', async () => {
    setup([
      { path: '/scoreboard', status: 500, body: apiError(500, 'Board down') },
      { path: '/scoreboard/graph', status: 500, body: apiError(500, 'Graph down') },
    ]);
    expect(await screen.findByText('Board down')).toBeInTheDocument();
    expect(screen.getByText('Graph down')).toBeInTheDocument();
  });

  it('shows the frozen badge', async () => {
    setup([
      {
        path: '/ctf',
        body: ctfStatus({
          frozen: true,
          freezeAt: '2026-01-01T11:00:00.000Z',
          phase: 'ENDED',
          endsAt: '2026-01-01T12:00:00.000Z',
        }),
      },
    ]);
    expect(await screen.findByText(/Frozen since/)).toBeInTheDocument();
  });

  it('joins the scoreboard room on connect (and again after a reconnect), leaves when navigating away', async () => {
    const socket = new FakeSocket();
    const { router } = setup([], socket);
    await screen.findByRole('table');
    expect(socket.emitted.filter((e) => e.event === 'scoreboard:subscribe')).toHaveLength(0);
    socket.serverEmit('connect');
    socket.serverEmit('disconnect', 'transport close');
    socket.serverEmit('connect');
    expect(socket.emitted.filter((e) => e.event === 'scoreboard:subscribe')).toHaveLength(2);
    router.navigate('/');
    expect(socket.emitted.at(-1)?.event).toBe('scoreboard:unsubscribe');
  });

  it('a scoreboard:update refetches the board; first bloods appear in the ticker', async () => {
    const socket = new FakeSocket();
    const { m } = setup([], socket);
    await screen.findByRole('table');
    expect(screen.getByText('First bloods appear here live.')).toBeInTheDocument();
    const before = m.callsTo('GET', '/scoreboard').length;
    socket.serverEmit('scoreboard:update', { top: [], frozen: false });
    await waitFor(() => expect(m.callsTo('GET', '/scoreboard').length).toBeGreaterThan(before));
    socket.serverEmit('solve:new', {
      challengeId: 'c1',
      challengeTitle: 'Tiny RSA',
      teamName: 'rev',
      username: 'bob',
      firstBlood: true,
      at: '2026-01-01T10:00:00.000Z',
    });
    socket.serverEmit('solve:new', {
      challengeId: 'c2',
      challengeTitle: 'Other',
      teamName: 'rev',
      username: 'bob',
      firstBlood: false,
      at: '2026-01-01T10:01:00.000Z',
    });
    const ticker = screen.getByRole('region', { name: 'First bloods' });
    expect(within(ticker).getAllByRole('listitem')).toHaveLength(1);
    expect(within(ticker).getByText('Tiny RSA')).toBeInTheDocument();
  });
});
