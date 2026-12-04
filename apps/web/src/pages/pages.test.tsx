import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { countdownTarget } from '@/lib/ctf';
import { ctfStatus, meResponse, mockApi, renderApp, signedIn } from '@/test/utils';

const row = (rank: number, name: string, score: number, solves: number) => ({
  rank,
  team: { id: `t${rank}`, name, slug: name, avatarUrl: null },
  score,
  solves,
  lastSolveAt: null,
});

describe('Home page', () => {
  afterEach(() => vi.useRealTimers());

  it('shows the CTF name, phase, countdown, stats and guest CTAs', async () => {
    const endsAt = new Date(Date.now() + 3_723_000).toISOString();
    mockApi([
      { path: '/ctf', body: ctfStatus({ name: 'Winter CTF', endsAt }) },
      {
        path: '/scoreboard',
        body: [
          row(1, 'pwners', 900, 4),
          row(2, 'rev', 500, 2),
          row(3, 'web', 100, 1),
          row(4, 'late', 0, 0),
        ],
      },
    ]);
    renderApp('/');
    expect(await screen.findByRole('heading', { name: 'Winter CTF' })).toBeInTheDocument();
    expect(screen.getByText('Live')).toBeInTheDocument();
    expect(screen.getByText('Ends in')).toBeInTheDocument();
    expect(screen.getByText(/^01:02:0\d$/)).toBeInTheDocument();
    const stats = screen.getByRole('region', { name: 'Statistics' });
    await waitFor(() => expect(within(stats).getByText('4')).toBeInTheDocument());
    expect(within(stats).getByText('7')).toBeInTheDocument();
    expect(within(stats).getByText('1. pwners')).toBeInTheDocument();
    expect(within(stats).queryByText('4. late')).toBeNull();
    expect(screen.getByRole('link', { name: 'Join the CTF' })).toHaveAttribute('href', '/register');
  });

  it('signed-in users get a direct link to the challenges; empty boards say so', async () => {
    mockApi([...signedIn(), { path: '/ctf', body: ctfStatus({ phase: 'ENDED', frozen: true }) }]);
    renderApp('/');
    expect(await screen.findByRole('link', { name: 'Go to challenges' })).toHaveAttribute(
      'href',
      '/challenges',
    );
    expect(screen.getByText('Finished · scoreboard frozen')).toBeInTheDocument();
    expect(screen.getByText('No scores yet.')).toBeInTheDocument();
  });

  it('countdownTarget follows the phase', () => {
    const s = ctfStatus({
      startsAt: '2030-01-01T00:00:00.000Z',
      endsAt: '2030-01-02T00:00:00.000Z',
    }) as never;
    expect(countdownTarget({ ...(s as object), phase: 'NOT_STARTED' } as never)).toEqual({
      label: 'Starts in',
      at: Date.parse('2030-01-01T00:00:00.000Z'),
    });
    expect(countdownTarget({ ...(s as object), phase: 'RUNNING' } as never)).toEqual({
      label: 'Ends in',
      at: Date.parse('2030-01-02T00:00:00.000Z'),
    });
    expect(countdownTarget({ ...(s as object), phase: 'ENDED' } as never)).toBeNull();
    expect(
      countdownTarget({ ...(s as object), phase: 'RUNNING', endsAt: null } as never),
    ).toBeNull();
  });
});

describe('Navbar', () => {
  it('guests see log in / register and the main links', async () => {
    mockApi();
    renderApp('/');
    const nav = screen.getByRole('navigation', { name: 'Main' });
    expect(await within(nav).findByRole('link', { name: 'Log in' })).toHaveAttribute(
      'href',
      '/login',
    );
    for (const name of ['Challenges', 'Scoreboard', 'Leaderboard', 'Teams']) {
      expect(within(nav).getByRole('link', { name })).toBeInTheDocument();
    }
  });

  it('players get level progress and an account menu without author/admin entries', async () => {
    mockApi(signedIn({ xp: 150 }));
    renderApp('/');
    const user = userEvent.setup();
    expect(await screen.findByRole('progressbar', { name: 'Level progress' })).toBeInTheDocument();
    expect(screen.getByText('150 XP')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Account menu' }));
    expect(await screen.findByRole('menuitem', { name: 'Profile' })).toBeInTheDocument();
    expect(screen.getByRole('menuitem', { name: 'Settings' })).toBeInTheDocument();
    expect(screen.queryByRole('menuitem', { name: 'Author' })).toBeNull();
    expect(screen.queryByRole('menuitem', { name: 'Admin' })).toBeNull();
  });

  it('admins see Author and Admin; menu items navigate; logout returns home as a guest', async () => {
    const m = mockApi([
      ...signedIn({ role: 'ADMIN', username: 'root' }),
      { method: 'POST', path: '/auth/logout', status: 204 },
    ]);
    const { router } = renderApp('/terms');
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'Account menu' }));
    expect(await screen.findByRole('menuitem', { name: 'Author' })).toBeInTheDocument();
    await user.click(screen.getByRole('menuitem', { name: 'Admin' }));
    await waitFor(() => expect(router.location.pathname).toBe('/admin'));

    for (const [item, path] of [
      ['Profile', '/users/root'],
      ['Settings', '/settings/profile'],
      ['Author', '/author'],
    ] as const) {
      await user.click(screen.getByRole('button', { name: 'Account menu' }));
      await user.click(await screen.findByRole('menuitem', { name: item }));
      await waitFor(() => expect(router.location.pathname).toBe(path));
    }

    await user.click(screen.getByRole('button', { name: 'Account menu' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Log out' }));
    await waitFor(() => expect(router.location.pathname).toBe('/'));
    expect(await screen.findByRole('link', { name: 'Log in' })).toBeInTheDocument();
    expect(m.callsTo('POST', '/auth/logout')).toHaveLength(1);
  });

  it('shows the avatar image when the user has one', async () => {
    mockApi([
      { method: 'POST', path: '/auth/refresh', body: { accessToken: 't' } },
      {
        path: '/auth/me',
        body: { ...meResponse(), user: { ...meResponse().user, avatarUrl: '/api/v1/files/x' } },
      },
    ]);
    const { container } = renderApp('/');
    await waitFor(() =>
      expect(container.querySelector('img[src="/api/v1/files/x"]')).not.toBeNull(),
    );
  });

  it('the mobile menu opens as a sheet and closes when a link is chosen', async () => {
    mockApi();
    const { router } = renderApp('/');
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Open menu' }));
    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('link', { name: 'Scoreboard' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(router.location.pathname).toBe('/scoreboard');
  });

  it('the theme toggle switches between dark and light', async () => {
    mockApi();
    renderApp('/');
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Switch to light theme' }));
    expect(document.documentElement.classList.contains('dark')).toBe(false);
    await user.click(screen.getByRole('button', { name: 'Switch to dark theme' }));
    expect(document.documentElement.classList.contains('dark')).toBe(true);
  });
});

describe('static pages', () => {
  it('footer links to Privacy and Terms', async () => {
    mockApi();
    renderApp('/');
    await screen.findByRole('link', { name: 'Log in' });
    const legal = screen.getByRole('navigation', { name: 'Legal' });
    expect(within(legal).getByRole('link', { name: 'Privacy' })).toHaveAttribute(
      'href',
      '/privacy',
    );
    expect(within(legal).getByRole('link', { name: 'Terms' })).toHaveAttribute('href', '/terms');
  });

  it('the privacy policy covers every section §15.4 requires', async () => {
    mockApi();
    renderApp('/privacy');
    await screen.findByRole('link', { name: 'Log in' });
    expect(
      await screen.findByRole('heading', { level: 1, name: 'Privacy Policy' }),
    ).toBeInTheDocument();
    const headings = screen.getAllByRole('heading', { level: 2 }).map((h) => h.textContent);
    for (const topic of [
      'responsible',
      'collect',
      'purposes',
      'Legal basis',
      'long',
      'Sharing',
      'Cookies',
      'rights',
      'Security',
      'Changes',
    ]) {
      expect(headings.some((h) => h?.includes(topic))).toBe(true);
    }
    expect(screen.getByText(/30 days/)).toBeInTheDocument();
    expect(screen.getByText('fh_rt')).toBeInTheDocument();
    expect(screen.getAllByRole('link', { name: 'contact@flaghub.local' }).length).toBeGreaterThan(
      0,
    );
  });

  it('the terms cover fair play, consequences, licence, disclaimer and termination', async () => {
    mockApi();
    renderApp('/terms');
    await screen.findByRole('heading', { level: 1, name: 'Terms of Service' });
    const headings = screen.getAllByRole('heading', { level: 2 }).map((h) => h.textContent);
    for (const topic of [
      'Eligibility',
      'account',
      'Fair play',
      'Consequences',
      'Content',
      'vulnerable',
      'liability',
      'Termination',
      'Changes',
    ]) {
      expect(headings.some((h) => h?.includes(topic))).toBe(true);
    }
    expect(screen.getByText(/Do not share flags/)).toBeInTheDocument();
  });

  it('unknown routes render the 404 page with a way home', async () => {
    mockApi();
    renderApp('/definitely/not/here');
    await screen.findByRole('link', { name: 'Log in' });
    expect(screen.getByText('404')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Back home' })).toHaveAttribute('href', '/');
  });

  it('the skip link targets the main landmark', async () => {
    mockApi();
    renderApp('/');
    await screen.findByRole('link', { name: 'Log in' });
    expect(screen.getByRole('link', { name: 'Skip to content' })).toHaveAttribute('href', '#main');
    expect(screen.getByRole('main')).toHaveAttribute('id', 'main');
  });
});
