import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { apiError, mockApi, renderApp } from '@/test/utils';

const user = (i: number, team = true) => ({
  rank: i,
  user: { id: `u${i}`, username: `player${i}`, avatarUrl: i === 1 ? '/api/v1/files/a' : null },
  team: team ? { id: 't1', name: 'pwners', slug: 'pwners' } : null,
  xp: 1000 - i,
  level: 3,
  achievementsCount: i,
});

describe('Leaderboard', () => {
  it('lists players with rank, team, level and XP; paginates through the URL', async () => {
    const m = mockApi([
      {
        path: '/leaderboard/users',
        reply: (c) => {
          const page = Number(c.query.get('page'));
          return [
            200,
            {
              items: page === 1 ? [user(1), user(2, false)] : [user(26)],
              page,
              pageSize: 25,
              total: 26,
            },
          ];
        },
      },
    ]);
    const { router } = renderApp('/leaderboard');
    const list = await screen.findByRole('list', { name: 'Players' });
    const items = within(list).getAllByRole('listitem');
    expect(items[0]).toHaveTextContent('1player1pwners1 achievementsLvl 3999 XP');
    expect(within(items[0]!).getByRole('link', { name: 'player1' })).toHaveAttribute(
      'href',
      '/users/player1',
    );
    expect(items[1]).not.toHaveTextContent('pwners');
    expect(screen.getByText('Page 1 of 2')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Previous/ })).toBeDisabled();

    const u = userEvent.setup();
    await u.click(screen.getByRole('button', { name: /Next/ }));
    expect(router.location.search).toBe('?page=2');
    expect(await screen.findByRole('link', { name: 'player26' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Next/ })).toBeDisabled();
    await u.click(screen.getByRole('button', { name: /Previous/ }));
    expect(router.location.search).toBe('');
    expect(m.callsTo('GET', '/leaderboard/users')[0]!.query.get('pageSize')).toBe('25');
  });

  it('search is debounced, resets to page 1 and reports no matches', async () => {
    const m = mockApi([
      {
        path: '/leaderboard/users',
        reply: (c) => [
          200,
          {
            items: c.query.get('q') ? [] : [user(1)],
            page: 1,
            pageSize: 25,
            total: c.query.get('q') ? 0 : 1,
          },
        ],
      },
    ]);
    const { router } = renderApp('/leaderboard?page=3');
    const u = userEvent.setup();
    await u.type(await screen.findByLabelText('Search players'), 'zed');
    await waitFor(() => expect(router.location.search).toBe('?q=zed'));
    expect(await screen.findByText('No players match “zed”.')).toBeInTheDocument();
    expect(
      m.calls.filter((c) => c.path === '/leaderboard/users' && c.query.get('q') === 'z'),
    ).toHaveLength(0);
  });

  it('empty and failing lists', async () => {
    mockApi([{ path: '/leaderboard/users', status: 500, body: apiError(500, 'Down') }]);
    renderApp('/leaderboard?page=abc');
    expect(await screen.findByText('Down')).toBeInTheDocument();
  });

  it('no players yet', async () => {
    mockApi([{ path: '/leaderboard/users', body: { items: [], page: 1, pageSize: 25, total: 0 } }]);
    renderApp('/leaderboard');
    expect(await screen.findByText('No players yet.')).toBeInTheDocument();
  });
});
