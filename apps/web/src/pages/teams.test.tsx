import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { teamDetail } from '@/test/fixtures';
import { apiError, mockApi, renderApp } from '@/test/utils';

const item = (i: number) => ({
  id: `t${i}`,
  name: `team${i}`,
  slug: `team${i}`,
  description: i === 1 ? 'The first' : null,
  avatarUrl: null,
  memberCount: 3,
  solveCount: 2,
  score: 100 * i,
  rank: i === 1 ? 1 : null,
});

describe('Teams list', () => {
  it('shows teams with rank, score and size; searches and paginates', async () => {
    const m = mockApi([
      {
        path: '/teams',
        reply: (c) => {
          if (c.query.get('q')) return [200, { items: [], page: 1, pageSize: 24, total: 0 }];
          const page = Number(c.query.get('page'));
          return [
            200,
            { items: page === 1 ? [item(1), item(2)] : [item(3)], page, pageSize: 24, total: 25 },
          ];
        },
      },
    ]);
    const { router } = renderApp('/teams');
    const list = await screen.findByRole('list', { name: 'Teams' });
    const first = within(list).getByRole('link', { name: /team1/ });
    expect(first).toHaveAttribute('href', '/teams/team1');
    expect(first).toHaveTextContent('#1');
    expect(first).toHaveTextContent('100 pts');
    expect(first).toHaveTextContent('The first');
    expect(within(list).getByRole('link', { name: /team2/ })).toHaveTextContent('Unranked');
    const u = userEvent.setup();
    await u.click(screen.getByRole('button', { name: /Next/ }));
    expect(await screen.findByRole('link', { name: /team3/ })).toBeInTheDocument();
    expect(router.location.search).toBe('?page=2');
    await u.type(screen.getByLabelText('Search teams'), 'zz');
    expect(await screen.findByText('No teams match “zz”.')).toBeInTheDocument();
    expect(m.callsTo('GET', '/teams').some((c) => c.query.get('q') === 'zz')).toBe(true);
  });

  it('empty and failing lists', async () => {
    mockApi([{ path: '/teams', status: 500, body: apiError(500, 'Teams down') }]);
    renderApp('/teams');
    expect(await screen.findByText('Teams down')).toBeInTheDocument();
  });

  it('no teams yet', async () => {
    mockApi([{ path: '/teams', body: { items: [], page: 1, pageSize: 24, total: 0 } }]);
    renderApp('/teams');
    expect(await screen.findByText('No teams yet.')).toBeInTheDocument();
  });
});

describe('Public team page', () => {
  it('shows members with the captain, score, rank and solves', async () => {
    mockApi([{ path: '/teams/pwners', body: teamDetail() }]);
    renderApp('/teams/pwners');
    expect(await screen.findByRole('heading', { name: 'pwners' })).toBeInTheDocument();
    expect(screen.getByText('Rank #2')).toBeInTheDocument();
    expect(screen.getByText('420 pts')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'alice' })).toHaveAttribute('href', '/users/alice');
    expect(screen.getByText('Captain')).toBeInTheDocument();
    expect(screen.getByText('SQLi 101')).toBeInTheDocument();
    expect(screen.getByText('First blood')).toBeInTheDocument();
  });

  it('unknown teams render the 404 page; other errors are shown', async () => {
    mockApi([{ path: '/teams/nope', status: 404, body: apiError(404, 'Team not found') }]);
    renderApp('/teams/nope');
    expect(await screen.findByText('Page not found')).toBeInTheDocument();
  });

  it('server errors are shown', async () => {
    mockApi([{ path: '/teams/x', status: 500, body: apiError(500, 'Down') }]);
    renderApp('/teams/x');
    expect(await screen.findByText('Down')).toBeInTheDocument();
  });

  it('unranked teams without solves', async () => {
    mockApi([
      { path: '/teams/x', body: teamDetail({ rank: null, solves: [], description: null }) },
    ]);
    renderApp('/teams/x');
    expect(await screen.findByText('Unranked')).toBeInTheDocument();
    await waitFor(() => expect(screen.getByText('No solves yet.')).toBeInTheDocument());
  });
});
