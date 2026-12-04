import { screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { achievementStats, profile } from '@/test/fixtures';
import { apiError, mockApi, renderApp, signedIn } from '@/test/utils';

describe('Profile page', () => {
  it('shows identity, team, level, badges (unlocked first) and solves', async () => {
    mockApi([
      { path: '/users/bob', body: profile() },
      { path: '/achievements', body: achievementStats },
    ]);
    renderApp('/users/bob');
    expect(await screen.findByRole('heading', { level: 1, name: 'bob' })).toBeInTheDocument();
    expect(screen.getByText('Author')).toBeInTheDocument();
    expect(screen.getByText('FR')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'pwners' })).toHaveAttribute('href', '/teams/pwners');
    expect(screen.getByLabelText('Captain of')).toBeInTheDocument();
    expect(screen.getByRole('progressbar', { name: 'Level 2 progress' })).toHaveAttribute(
      'aria-valuenow',
      '17',
    );
    const grid = await screen.findByRole('list', { name: 'Achievements' });
    const items = within(grid).getAllByRole('listitem');
    expect(items.map((i) => i.getAttribute('aria-label'))).toEqual([
      'Hello, World, unlocked',
      'First Blood, locked',
      'Mystery, locked',
    ]);
    expect(items[0]).toHaveTextContent('% of players');
    expect(screen.getByRole('heading', { name: 'Achievements (1 / 3)' })).toBeInTheDocument();
    expect(screen.getByText('SQLi 101')).toBeInTheDocument();
    expect(screen.queryByText('Edit profile')).toBeNull();
    expect(screen.queryByText('Recent XP')).toBeNull();
  });

  it('my own profile links to settings and lists recent XP', async () => {
    mockApi([
      ...signedIn(),
      {
        path: '/users/alice',
        body: profile({
          id: 'u-1',
          username: 'alice',
          role: 'PLAYER',
          team: null,
          country: null,
          bio: null,
        }),
      },
      { path: '/achievements', body: achievementStats },
      {
        path: '/users/me/progress',
        body: {
          xp: 150,
          level: 2,
          xpForCurrent: 100,
          xpForNext: 400,
          progress: 0.16,
          recentXp: [
            { amount: 50, reason: 'FIRST_BLOOD', refId: 'c', createdAt: '' },
            { amount: 7, reason: 'OTHER', refId: null, createdAt: '' },
          ],
        },
      },
    ]);
    renderApp('/users/alice');
    expect(await screen.findByRole('link', { name: 'Edit profile' })).toHaveAttribute(
      'href',
      '/settings/profile',
    );
    expect(await screen.findByText('Recent XP')).toBeInTheDocument();
    expect(screen.getByText('First blood')).toBeInTheDocument();
    expect(screen.getByText('+50')).toBeInTheDocument();
    expect(screen.getByText('OTHER')).toBeInTheDocument();
    expect(screen.queryByText('Author')).toBeNull();
  });

  it('badges still show when /achievements fails', async () => {
    mockApi([
      { path: '/users/bob', body: profile() },
      { path: '/achievements', status: 500, body: apiError(500, 'x') },
    ]);
    renderApp('/users/bob');
    const grid = await screen.findByRole('list', { name: 'Achievements' });
    expect(within(grid).getAllByRole('listitem')).toHaveLength(1);
    expect(grid).not.toHaveTextContent('% of players');
  });

  it('unknown users render 404; other errors are shown', async () => {
    mockApi([{ path: '/users/ghost', status: 404, body: apiError(404, 'User not found') }]);
    renderApp('/users/ghost');
    expect(await screen.findByText('Page not found')).toBeInTheDocument();
  });

  it('shows server errors', async () => {
    mockApi([{ path: '/users/x', status: 500, body: apiError(500, 'Down') }]);
    renderApp('/users/x');
    expect(await screen.findByText('Down')).toBeInTheDocument();
  });
});
