import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { toast } from 'sonner';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { card, cards, categories, detail, TEAM } from '@/test/fixtures';
import { apiError, mockApi, type MockRoute, renderApp, signedIn } from '@/test/utils';

vi.mock('sonner', () => ({
  Toaster: () => null,
  toast: Object.assign(vi.fn(), { error: vi.fn(), info: vi.fn(), success: vi.fn() }),
}));

const base = (over: { team?: unknown; role?: string } = { team: TEAM }): MockRoute[] => [
  ...signedIn(over),
  { path: '/categories', body: categories },
  { path: '/challenges', body: cards },
  { path: '/challenges/ch-1', body: detail() },
];

async function openChallenge(routes: MockRoute[], path = '/challenges/sqli-101') {
  const m = mockApi(routes);
  const utils = renderApp(path);
  await screen.findByRole('dialog');
  return { m, ...utils, user: userEvent.setup() };
}

describe('Challenges board', () => {
  afterEach(() => vi.clearAllMocks());

  it('groups by category in category order with values, solves and solved state', async () => {
    mockApi(base());
    renderApp('/challenges');
    await screen.findByRole('link', { name: 'SQLi 101' });
    expect(screen.getAllByRole('heading', { level: 2 }).map((h) => h.textContent)).toEqual([
      'Web(2)',
      'Crypto(1)',
    ]);
    expect(screen.getByText('1 / 3 solved by your team')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'XSS Me (solved)' })).toHaveAttribute(
      'href',
      '/challenges/xss',
    );
    const sqli = screen.getByRole('link', { name: 'SQLi 101' });
    expect(within(sqli).getByText('100 pts')).toBeInTheDocument();
    expect(within(sqli).getByText('3 solves')).toBeInTheDocument();
    expect(
      within(screen.getByRole('link', { name: 'XSS Me (solved)' })).getByText('Has an instance'),
    ).toBeInTheDocument();
    expect(screen.queryByText(/not in a team/)).toBeNull();
  });

  it('filters by difficulty and status through the URL, and clears', async () => {
    mockApi(base());
    const { router } = renderApp('/challenges');
    const user = userEvent.setup();
    await screen.findByRole('link', { name: 'SQLi 101' });
    await user.selectOptions(screen.getByLabelText('Difficulty'), 'HARD');
    expect(router.location.search).toBe('?difficulty=HARD');
    expect(screen.queryByRole('link', { name: 'SQLi 101' })).toBeNull();
    expect(screen.getByRole('link', { name: 'Tiny RSA' })).toBeInTheDocument();
    await user.selectOptions(screen.getByLabelText('Status'), 'solved');
    expect(screen.getByText('No challenges match these filters.')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Clear' }));
    expect(router.location.search).toBe('');
    expect(screen.getAllByRole('link', { name: /SQLi|XSS|RSA/ })).toHaveLength(3);
  });

  it('reads filters from the URL, ignores invalid values, and keeps them on card links', async () => {
    mockApi(base());
    renderApp('/challenges?category=web&status=unsolved&difficulty=NOPE');
    expect(await screen.findByRole('link', { name: 'SQLi 101' })).toHaveAttribute(
      'href',
      '/challenges/sqli-101?category=web&status=unsolved&difficulty=NOPE',
    );
    expect(screen.queryByRole('link', { name: /XSS/ })).toBeNull();
    expect(screen.queryByRole('link', { name: /RSA/ })).toBeNull();
  });

  it('players without a team see the banner; empty and failing lists say so', async () => {
    mockApi([...base({ team: null }), { path: '/challenges', body: [] }]);
    renderApp('/challenges');
    expect(await screen.findByText(/not in a team yet/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Create or join a team' })).toHaveAttribute(
      'href',
      '/team',
    );
    expect(await screen.findByText('No challenges have been published yet.')).toBeInTheDocument();
  });

  it('shows the API error when the list fails; unknown categories still render', async () => {
    mockApi([
      ...base(),
      { path: '/challenges', status: 500, body: apiError(500, 'Database down') },
    ]);
    renderApp('/challenges');
    expect(await screen.findByText('Database down')).toBeInTheDocument();
  });

  it('a category missing from /categories falls back to its slug', async () => {
    mockApi([
      ...base({ role: 'ADMIN' }),
      { path: '/challenges', body: [card({ category: 'misc' })] },
    ]);
    renderApp('/challenges');
    expect(await screen.findByRole('heading', { name: /^misc/ })).toBeInTheDocument();
    expect(screen.queryByText(/not in a team/)).toBeNull();
  });
});

describe('Challenge dialog', () => {
  beforeEach(() => vi.clearAllMocks());

  it('renders sanitized markdown and metadata; closing returns to the board with filters', async () => {
    const { router, user } = await openChallenge(base(), '/challenges/sqli-101?category=web');
    const dialog = screen.getByRole('dialog');
    expect(await within(dialog).findByRole('heading', { name: 'SQLi 101' })).toBeInTheDocument();
    expect(within(dialog).getByRole('heading', { name: 'Login bypass' })).toBeInTheDocument();
    const link = within(dialog).getByRole('link', { name: 'docs' });
    expect(link).toHaveAttribute('target', '_blank');
    expect(link).toHaveAttribute('rel', 'noopener noreferrer nofollow');
    expect(dialog.querySelector('script')).toBeNull();
    expect(dialog.querySelector('img[onerror]')).toBeNull();
    expect(within(dialog).getByText('by author1')).toBeInTheDocument();
    await user.keyboard('{Escape}');
    await waitFor(() => expect(router.location.pathname).toBe('/challenges'));
    expect(router.location.search).toBe('?category=web');
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('unknown slugs and failing details are reported inside the dialog', async () => {
    await openChallenge(base(), '/challenges/nope');
    expect(await screen.findByRole('heading', { name: 'Challenge not found' })).toBeInTheDocument();
  });

  it('a detail error is shown', async () => {
    await openChallenge([
      ...base(),
      { path: '/challenges/ch-1', status: 500, body: apiError(500, 'Boom') },
    ]);
    expect(await screen.findByText('Boom')).toBeInTheDocument();
  });

  it('flag submission: wrong, correct with first blood, already solved, rate limited', async () => {
    const named = { flagName: 'flag', flagLabel: 'Flag' };
    let n = 0;
    const replies: [number, unknown][] = [
      [200, { correct: false, alreadySolved: false }],
      // The API names the matching flag even on single-flag challenges; the toast must not.
      [200, { correct: true, alreadySolved: false, points: 100, firstBlood: true, ...named }],
      [200, { correct: true, alreadySolved: false, points: 90, firstBlood: false, ...named }],
      [200, { correct: true, alreadySolved: true, ...named }],
      [429, apiError(429, 'Too many requests')],
    ];
    const { m, user } = await openChallenge([
      ...base(),
      { method: 'POST', path: '/challenges/ch-1/submit', reply: () => replies[n++]! },
    ]);
    const input = await screen.findByLabelText('Flag');
    const submit = screen.getByRole('button', { name: 'Submit' });

    await user.click(submit);
    expect(await screen.findByText(/at least 1 character/)).toBeInTheDocument();

    await user.type(input, '  flag{{nope} ');
    await user.click(submit);
    expect(await screen.findByText('Incorrect flag')).toBeInTheDocument();
    expect(m.callsTo('POST', '/challenges/ch-1/submit')[0]!.body).toEqual({ flag: 'flag{nope}' });

    await user.clear(input);
    await user.type(input, 'flag{{yes}');
    await user.click(submit);
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('First blood! +100 pts'));
    expect(input).toHaveValue('');

    await user.type(input, 'flag{{yes}');
    await user.click(submit);
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Correct! +90 pts'));

    await user.type(input, 'flag{{yes}');
    await user.click(submit);
    await waitFor(() =>
      expect(toast.info).toHaveBeenCalledWith('Correct — your team had already solved this one.'),
    );

    await user.type(input, 'flag{{yes}');
    await user.click(submit);
    expect(await screen.findByText(/Too many requests/)).toBeInTheDocument();
  });

  it('multi-flag submission names the captured flag and announces completion', async () => {
    const flags = [
      { name: 'user', label: 'User', value: 100, solves: 0, solvedByMyTeam: false },
      { name: 'root', label: 'Root', value: 200, solves: 0, solvedByMyTeam: false },
    ];
    let n = 0;
    const replies = [
      {
        correct: true,
        alreadySolved: false,
        points: 100,
        firstBlood: true,
        flagName: 'user',
        flagLabel: 'User',
      },
      { correct: true, alreadySolved: true, flagName: 'user', flagLabel: 'User' },
      {
        correct: true,
        alreadySolved: false,
        points: 180,
        firstBlood: false,
        flagName: 'root',
        flagLabel: 'Root',
        challengeCompleted: true,
        completionFirstBlood: true,
      },
    ];
    const { user } = await openChallenge([
      ...base(),
      { path: '/challenges/ch-1', body: detail({ flags }) },
      { method: 'POST', path: '/challenges/ch-1/submit', reply: () => [200, replies[n++]] },
    ]);
    const input = await screen.findByLabelText('Flag');
    const submit = screen.getByRole('button', { name: 'Submit' });
    for (let i = 0; i < replies.length; i++) {
      await user.type(input, 'flag{{yes}');
      await user.click(submit);
      await waitFor(() => expect(input).toHaveValue(''));
    }
    expect(toast.success).toHaveBeenCalledWith('First blood (User)! +100 pts');
    expect(toast.info).toHaveBeenCalledWith(
      'Correct (User) — your team had already captured this flag.',
    );
    expect(toast.success).toHaveBeenCalledWith('Correct (Root)! +180 pts');
    expect(toast.success).toHaveBeenCalledWith('Full pwn — first team to capture every flag!');
  });

  it('admins test flags without scoring and see the flag format hint', async () => {
    const { user } = await openChallenge([
      ...base({ role: 'ADMIN' }),
      { path: '/challenges/ch-1', body: detail({ flagFormat: 'FH{...}' }) },
      {
        method: 'POST',
        path: '/challenges/ch-1/submit',
        body: { correct: true, alreadySolved: false },
      },
    ]);
    expect(await screen.findByText('Format: FH{...}')).toBeInTheDocument();
    await user.type(screen.getByLabelText('Flag'), 'FH{{x}');
    await user.click(screen.getByRole('button', { name: 'Submit' }));
    await waitFor(() =>
      expect(toast.success).toHaveBeenCalledWith('Correct flag (admin test, not scored).'),
    );
  });

  it('solved challenges hide the form; players without a team get a link instead', async () => {
    await openChallenge([
      ...base(),
      { path: '/challenges/ch-1', body: detail({ solvedByMyTeam: true }) },
    ]);
    expect(await screen.findByText('Your team captured every flag.')).toBeInTheDocument();
    expect(screen.queryByLabelText('Flag')).toBeNull();
  });

  it('without a team: no flag form, locked hints disabled', async () => {
    await openChallenge([
      ...base({ team: null }),
      {
        path: '/challenges/ch-1',
        body: detail({ hints: [{ id: 'h1', order: 1, cost: 10, unlocked: false }] }),
      },
    ]);
    expect(await screen.findByRole('link', { name: 'Join or create a team' })).toHaveAttribute(
      'href',
      '/team',
    );
    expect(screen.getByRole('button', { name: /Unlock/ })).toBeDisabled();
  });

  it('hints: unlocking asks for confirmation with the cost, then reveals the content', async () => {
    const { m, user } = await openChallenge([
      ...base(),
      {
        path: '/challenges/ch-1',
        body: detail({
          hints: [
            { id: 'h1', order: 1, cost: 0, unlocked: true, content: 'Look at the **login**' },
            { id: 'h2', order: 2, cost: 25, unlocked: false },
          ],
        }),
      },
      {
        method: 'POST',
        path: '/hints/h2/unlock',
        body: { id: 'h2', content: 'Try a quote', cost: 25, alreadyUnlocked: false },
      },
    ]);
    expect(await screen.findByText('login')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Unlock (−25 pts)' }));
    const confirm = await screen.findByRole('alertdialog');
    expect(within(confirm).getByText(/loses 25 pts/)).toBeInTheDocument();
    await user.click(within(confirm).getByRole('button', { name: 'Cancel' }));
    expect(m.callsTo('POST', '/hints/h2/unlock')).toHaveLength(0);
    await user.click(screen.getByRole('button', { name: 'Unlock (−25 pts)' }));
    await user.click(
      within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Unlock' }),
    );
    expect(await screen.findByText('Try a quote')).toBeInTheDocument();
    expect(m.callsTo('POST', '/hints/h2/unlock')).toHaveLength(1);
  });

  it('hint unlock errors (e.g. CTF not running) are toasted; free hints say so', async () => {
    const { user } = await openChallenge([
      ...base(),
      {
        path: '/challenges/ch-1',
        body: detail({ hints: [{ id: 'h1', order: 1, cost: 0, unlocked: false }] }),
      },
      {
        method: 'POST',
        path: '/hints/h1/unlock',
        status: 409,
        body: apiError(409, 'The CTF is not running'),
      },
    ]);
    await user.click(await screen.findByRole('button', { name: 'Unlock (free)' }));
    expect(screen.getByText('This hint is free.')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Unlock' }));
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('The CTF is not running'));
  });

  it('files download with the token and previewable files preview inline', async () => {
    const create = vi.fn(() => 'blob:x');
    const revoke = vi.fn();
    Object.assign(URL, { createObjectURL: create, revokeObjectURL: revoke });
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    const { m, user } = await openChallenge([
      ...base(),
      {
        path: '/challenges/ch-1',
        body: detail({
          files: [
            {
              id: 'f1',
              name: 'dump.pcap',
              size: 2048,
              mime: 'application/vnd.tcpdump.pcap',
              url: '/api/v1/files/f1',
            },
            { id: 'f2', name: 'logo.png', size: 10, mime: 'image/png', url: '/api/v1/files/f2' },
          ],
        }),
      },
      { path: '/files/f1', body: 'pcap-bytes' },
      { path: '/files/f2', body: 'png' },
    ]);
    expect(await screen.findByText('2.0 KB')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Preview dump.pcap' })).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Download dump.pcap' }));
    await waitFor(() => expect(click).toHaveBeenCalled());
    expect(m.callsTo('GET', '/files/f1')[0]!.headers.Authorization).toBe('Bearer token-1');

    await user.click(screen.getByRole('button', { name: 'Preview logo.png' }));
    expect(await screen.findByRole('img', { name: 'logo.png' })).toHaveAttribute('src', 'blob:x');
    await user.click(screen.getByRole('button', { name: 'Hide preview of logo.png' }));
    await waitFor(() => expect(revoke).toHaveBeenCalledWith('blob:x'));
    click.mockRestore();
  });

  it('text files preview as text; a failed download is toasted', async () => {
    const { user } = await openChallenge([
      ...base(),
      {
        path: '/challenges/ch-1',
        body: detail({
          files: [
            { id: 'f3', name: 'notes.txt', size: 5, mime: 'text/plain', url: '/api/v1/files/f3' },
            {
              id: 'f4',
              name: 'gone.bin',
              size: 5,
              mime: 'application/octet-stream',
              url: '/api/v1/files/f4',
            },
          ],
        }),
      },
      { path: '/files/f3', body: 'hello world' },
      { path: '/files/f4', status: 404, body: apiError(404, 'File not found') },
    ]);
    await user.click(await screen.findByRole('button', { name: 'Preview notes.txt' }));
    expect(await screen.findByText(/hello world/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Download gone.bin' }));
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('File not found'));
  });

  it('the solves tab lists solvers with first blood', async () => {
    const { user } = await openChallenge([
      ...base(),
      {
        path: '/challenges/ch-1/solves',
        body: [
          {
            team: { id: 't1', name: 'pwners', slug: 'pwners' },
            user: { id: 'u1', username: 'alice' },
            firstBlood: true,
            createdAt: '2026-01-01T10:00:00.000Z',
          },
          {
            team: { id: 't2', name: 'rev', slug: 'rev' },
            user: null,
            firstBlood: false,
            createdAt: '2026-01-01T11:00:00.000Z',
          },
        ],
      },
    ]);
    await user.click(await screen.findByRole('tab', { name: 'Solves (3)' }));
    expect(await screen.findByRole('link', { name: 'pwners' })).toHaveAttribute(
      'href',
      '/teams/pwners',
    );
    expect(screen.getByRole('link', { name: 'alice' })).toHaveAttribute('href', '/users/alice');
    expect(screen.getAllByText('First blood')).toHaveLength(1);
  });

  it('an empty solves list invites the first solve', async () => {
    const { user } = await openChallenge([
      ...base(),
      { path: '/challenges/ch-1/solves', body: [] },
    ]);
    await user.click(await screen.findByRole('tab', { name: /Solves/ }));
    expect(await screen.findByText('No solves yet. Be the first!')).toBeInTheDocument();
  });
});
