import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { toast } from 'sonner';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fromLocalInput, toLocalInput } from '@/lib/datetime';
import { authorCategories, authorChallenge } from '@/test/fixtures';
import { apiError, FakeSocket, mockApi, type MockRoute, renderApp, signedIn } from '@/test/utils';

vi.mock('sonner', () => ({
  Toaster: () => null,
  toast: Object.assign(vi.fn(), { error: vi.fn(), info: vi.fn(), success: vi.fn() }),
}));

const admin = (extra: MockRoute[] = []): MockRoute[] => [...signedIn({ role: 'ADMIN' }), ...extra];
const paged = <T,>(items: T[], total = items.length) => ({ items, page: 1, pageSize: 25, total });

const stats = (over: Record<string, unknown> = {}) => ({
  users: { total: 42, banned: 2, online: 7 },
  teams: 9,
  challenges: { published: 12, inReview: 1 },
  solves: 88,
  submissions: { lastHour: 30, correctLastHour: 5 },
  activeInstances: 3,
  openFlagShareAlerts: 0,
  ...over,
});

const adminUser = (over: Record<string, unknown> = {}) => ({
  id: 'u-2',
  email: 'bob@example.com',
  username: 'bob',
  role: 'PLAYER',
  xp: 0,
  level: 1,
  totpEnabled: false,
  banned: null as { at: string; reason: string } | null,
  team: null as unknown,
  lastSeenAt: null,
  createdAt: '2026-01-01T00:00:00.000Z',
  ...over,
});

beforeEach(() => vi.clearAllMocks());

describe('admin guard and dashboard', () => {
  it('non-admins get 404', async () => {
    mockApi(signedIn({ role: 'AUTHOR' }));
    renderApp('/admin');
    expect(await screen.findByText('Page not found')).toBeInTheDocument();
  });

  it('shows live counters with links; admin WS events refresh them', async () => {
    let alerts = 0;
    const socket = new FakeSocket();
    mockApi(
      admin([{ path: '/admin/stats', reply: () => [200, stats({ openFlagShareAlerts: alerts })] }]),
    );
    renderApp('/admin', { socket });
    const s = await screen.findByRole('region', { name: 'Statistics' });
    expect(within(s).getByText('42')).toBeInTheDocument();
    expect(within(s).getByText('7 online · 2 banned')).toBeInTheDocument();
    expect(within(s).getByText('5 correct')).toBeInTheDocument();
    expect(within(s).getByRole('link', { name: /Awaiting review/ })).toHaveAttribute(
      'href',
      '/admin/challenges',
    );
    alerts = 4;
    socket.serverEmit('admin:flag-share', {
      id: 'a',
      challenge: { id: 'c', title: 'x' },
      ownerTeam: { id: 't', name: 'a' },
      submitterTeam: { id: 't2', name: 'b' },
      submitter: { id: 'u', username: 'u', avatarUrl: null },
      createdAt: '',
    });
    await waitFor(() =>
      expect(within(s).getByRole('link', { name: /flag-sharing alerts/ })).toHaveTextContent('4'),
    );
  });

  it('errors are shown; the sidebar navigates', async () => {
    mockApi(
      admin([
        { path: '/admin/stats', status: 500, body: apiError(500, 'Stats down') },
        { path: '/admin/audit-logs', body: paged([]) },
      ]),
    );
    const { router } = renderApp('/admin');
    expect(await screen.findByText('Stats down')).toBeInTheDocument();
    await userEvent.setup().click(
      within(screen.getByRole('navigation', { name: 'Admin' })).getByRole('link', {
        name: 'Audit log',
      }),
    );
    expect(router.location.pathname).toBe('/admin/audit');
    expect(await screen.findByText('No entries.')).toBeInTheDocument();
  });
});

describe('admin users', () => {
  it('filters by search, role and status in the URL', async () => {
    const m = mockApi(admin([{ path: '/admin/users', body: paged([adminUser()]) }]));
    const { router } = renderApp('/admin/users');
    await screen.findByRole('list', { name: 'Users' });
    const user = userEvent.setup();
    await user.selectOptions(screen.getByLabelText('Role'), 'AUTHOR');
    await user.selectOptions(screen.getByLabelText('Status'), '1');
    await user.type(screen.getByLabelText('Search users'), 'bo');
    await waitFor(() => expect(router.location.search).toBe('?role=AUTHOR&banned=1&q=bo'));
    await waitFor(() => {
      const q = m.callsTo('GET', '/admin/users').at(-1)!.query;
      expect([q.get('role'), q.get('banned'), q.get('q'), q.get('pageSize')]).toEqual([
        'AUTHOR',
        'true',
        'bo',
        '25',
      ]);
    });
    await user.selectOptions(screen.getByLabelText('Status'), '0');
    await waitFor(() =>
      expect(m.callsTo('GET', '/admin/users').at(-1)!.query.get('banned')).toBe('false'),
    );
    await user.selectOptions(screen.getByLabelText('Role'), '');
    expect(router.location.search).not.toContain('role');
  });

  it('changes roles, bans with a reason, unbans; cannot act on self', async () => {
    let users = [
      adminUser(),
      adminUser({ id: 'u-1', username: 'alice', email: 'alice@example.com', role: 'ADMIN' }),
    ];
    const m = mockApi(
      admin([
        { path: '/admin/users', reply: () => [200, paged(users)] },
        {
          method: 'PATCH',
          path: '/admin/users/u-2',
          reply: (c) => {
            const b = c.body as { role?: string; banned?: { reason: string } | null };
            users = users.map((u) =>
              u.id === 'u-2'
                ? {
                    ...u,
                    ...(b.role ? { role: b.role } : {}),
                    ...('banned' in b
                      ? { banned: b.banned ? { at: 'now', reason: b.banned.reason } : null }
                      : {}),
                  }
                : u,
            );
            return [200, {}];
          },
        },
      ]),
    );
    renderApp('/admin/users');
    const user = userEvent.setup();
    const list = await screen.findByRole('list', { name: 'Users' });
    const alice = within(list).getByText('alice').closest('li')!;
    expect(within(alice).getByText('You')).toBeInTheDocument();
    expect(within(alice).getByRole('combobox')).toBeDisabled();
    expect(within(alice).getByRole('button', { name: 'Ban alice' })).toBeDisabled();
    expect(within(alice).getByRole('button', { name: 'Delete alice' })).toBeDisabled();

    await user.selectOptions(screen.getByRole('combobox', { name: 'Role of bob' }), 'AUTHOR');
    await waitFor(() =>
      expect(m.callsTo('PATCH', '/admin/users/u-2')[0]!.body).toEqual({ role: 'AUTHOR' }),
    );

    await user.click(screen.getByRole('button', { name: 'Ban bob' }));
    const dlg = await screen.findByRole('dialog');
    await user.click(within(dlg).getByRole('button', { name: 'Ban' }));
    expect(await within(dlg).findByText('Give a reason')).toBeInTheDocument();
    await user.type(within(dlg).getByLabelText(/Reason/), 'Flag sharing');
    await user.click(within(dlg).getByRole('button', { name: 'Ban' }));
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('bob was banned'));
    expect(await screen.findByText('Reason: Flag sharing')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Unban bob' }));
    await waitFor(() => expect(screen.queryByText('Banned', { selector: 'span' })).toBeNull());
    expect(m.callsTo('PATCH', '/admin/users/u-2').at(-1)!.body).toEqual({ banned: null });
  });

  it('ban errors stay in the dialog; cancel closes it; patch errors toast', async () => {
    mockApi(
      admin([
        { path: '/admin/users', body: paged([adminUser()]) },
        {
          method: 'PATCH',
          path: '/admin/users/u-2',
          status: 400,
          body: apiError(400, 'You cannot do that'),
        },
      ]),
    );
    renderApp('/admin/users');
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'Ban bob' }));
    const dlg = await screen.findByRole('dialog');
    await user.type(within(dlg).getByLabelText(/Reason/), 'x');
    await user.click(within(dlg).getByRole('button', { name: 'Ban' }));
    expect(await within(dlg).findByText('You cannot do that')).toBeInTheDocument();
    await user.click(within(dlg).getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await user.selectOptions(screen.getByRole('combobox', { name: 'Role of bob' }), 'ADMIN');
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('You cannot do that'));
  });

  it('resets 2FA and deletes after confirmation', async () => {
    const m = mockApi(
      admin([
        {
          path: '/admin/users',
          body: paged([
            adminUser({
              totpEnabled: true,
              team: { id: 't', name: 'pwners', slug: 'pwners', role: 'MEMBER' },
            }),
          ]),
        },
        { method: 'POST', path: '/admin/users/u-2/2fa/reset', status: 204 },
        { method: 'DELETE', path: '/admin/users/u-2', status: 204 },
      ]),
    );
    renderApp('/admin/users');
    const user = userEvent.setup();
    expect(await screen.findByText(/· pwners ·/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Reset 2FA of bob' }));
    await user.click(
      within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Reset 2FA' }),
    );
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('2FA reset for bob'));
    await user.click(screen.getByRole('button', { name: 'Delete bob' }));
    const dlg = await screen.findByRole('alertdialog');
    await user.click(within(dlg).getByRole('button', { name: 'Cancel' }));
    expect(m.callsTo('DELETE', '/admin/users/u-2')).toHaveLength(0);
    await user.click(screen.getByRole('button', { name: 'Delete bob' }));
    await user.click(
      within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Delete user' }),
    );
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('bob was deleted'));
  });

  it('delete failures toast', async () => {
    mockApi(
      admin([
        { path: '/admin/users', body: paged([adminUser()]) },
        { method: 'DELETE', path: '/admin/users/u-2', status: 400, body: apiError(400, 'Nope') },
      ]),
    );
    renderApp('/admin/users');
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'Delete bob' }));
    await user.click(
      within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Delete user' }),
    );
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('Nope'));
  });

  it('creates users (shared validation, server conflicts on fields)', async () => {
    const m = mockApi(
      admin([
        { path: '/admin/users', body: paged([]) },
        {
          method: 'POST',
          path: '/admin/users',
          reply: (c) =>
            (c.body as { username: string }).username === 'taken'
              ? [
                  409,
                  apiError(409, 'Taken', {
                    details: [{ path: ['username'], message: 'This username is already taken' }],
                  }),
                ]
              : [201, {}],
        },
      ]),
    );
    renderApp('/admin/users');
    const user = userEvent.setup();
    expect(await screen.findByText('No users match.')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'New user' }));
    const form = await screen.findByRole('form', { name: 'Create user' });
    await user.click(within(form).getByRole('button', { name: 'Create' }));
    expect(await within(form).findAllByRole('alert')).not.toHaveLength(0);
    await user.type(within(form).getByLabelText('Email'), 'carol@example.com');
    await user.type(within(form).getByLabelText('Username'), 'taken');
    await user.type(within(form).getByLabelText('Initial password'), 'Str0ng-Passw0rd');
    await user.selectOptions(within(form).getByLabelText('Role'), 'AUTHOR');
    await user.click(within(form).getByRole('button', { name: 'Create' }));
    expect(await within(form).findByText('This username is already taken')).toBeInTheDocument();
    await user.clear(within(form).getByLabelText('Username'));
    await user.type(within(form).getByLabelText('Username'), 'carol');
    await user.click(within(form).getByRole('button', { name: 'Create' }));
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('carol created'));
    expect(m.callsTo('POST', '/admin/users').at(-1)!.body).toEqual({
      email: 'carol@example.com',
      username: 'carol',
      password: 'Str0ng-Passw0rd',
      role: 'AUTHOR',
    });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('list errors', async () => {
    mockApi(admin([{ path: '/admin/users', status: 500, body: apiError(500, 'Users down') }]));
    renderApp('/admin/users');
    expect(await screen.findByText('Users down')).toBeInTheDocument();
  });
});

describe('admin teams', () => {
  const team = (over: Record<string, unknown> = {}) => ({
    id: 't1',
    name: 'pwners',
    slug: 'pwners',
    description: null,
    avatarUrl: null,
    memberCount: 3,
    solveCount: 4,
    score: 300,
    rank: 1,
    ...over,
  });

  it('deletes teams with a warning about solves', async () => {
    let teams = [team(), team({ id: 't2', name: 'empty', slug: 'empty', solveCount: 0 })];
    const m = mockApi(
      admin([
        {
          path: '/teams',
          reply: () => [200, { items: teams, page: 1, pageSize: 24, total: teams.length }],
        },
        { method: 'DELETE', path: '/teams/t1', reply: () => ((teams = teams.slice(1)), [204]) },
        { method: 'DELETE', path: '/teams/t2', status: 404, body: apiError(404, 'Team not found') },
      ]),
    );
    renderApp('/admin/teams');
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'Delete pwners' }));
    let dlg = await screen.findByRole('alertdialog');
    expect(dlg).toHaveTextContent('Its 4 solves are removed');
    await user.click(within(dlg).getByRole('button', { name: 'Delete team' }));
    await waitFor(() => expect(screen.queryByText('pwners')).toBeNull());
    expect(m.callsTo('DELETE', '/teams/t1')).toHaveLength(1);
    await user.click(screen.getByRole('button', { name: 'Delete empty' }));
    dlg = await screen.findByRole('alertdialog');
    expect(dlg).toHaveTextContent('Members are removed and notified.');
    await user.click(within(dlg).getByRole('button', { name: 'Cancel' }));
    await user.click(screen.getByRole('button', { name: 'Delete empty' }));
    await user.click(
      within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Delete team' }),
    );
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('Team not found'));
  });

  it('empty and error states', async () => {
    mockApi(admin([{ path: '/teams', status: 500, body: apiError(500, 'Teams down') }]));
    renderApp('/admin/teams');
    expect(await screen.findByText('Teams down')).toBeInTheDocument();
  });

  it('no teams', async () => {
    mockApi(admin([{ path: '/teams', body: { items: [], page: 1, pageSize: 24, total: 0 } }]));
    renderApp('/admin/teams');
    expect(await screen.findByText('No teams match.')).toBeInTheDocument();
  });
});

describe('admin challenges', () => {
  it('shows the review queue with actions and re-imports from disk', async () => {
    const m = mockApi(
      admin([
        {
          path: '/author/challenges',
          body: [
            authorChallenge({
              state: 'REVIEW',
              instanceType: 'HTTP',
              author: { id: 'u3', username: 'carol' },
            }),
            authorChallenge({ id: 'ac-2', title: 'RSA', state: 'PUBLISHED' }),
          ],
        },
        { method: 'POST', path: '/admin/challenges/ac-1/state', body: {} },
        {
          method: 'POST',
          path: '/admin/challenges/import',
          body: {
            created: ['a'],
            updated: ['b', 'c'],
            skipped: [],
            errors: [{ slug: 'bad', message: 'Invalid manifest' }],
          },
        },
      ]),
    );
    renderApp('/admin/challenges');
    const user = userEvent.setup();
    const queue = await screen.findByRole('list', { name: 'Review queue' });
    expect(within(queue).getByText(/static flag · HTTP · by carol/)).toBeInTheDocument();
    await user.click(within(queue).getByRole('button', { name: 'Publish' }));
    await waitFor(() =>
      expect(m.callsTo('POST', '/admin/challenges/ac-1/state')[0]!.body).toEqual({
        state: 'PUBLISHED',
      }),
    );
    expect(
      within(screen.getByRole('list', { name: 'Other challenges' })).getByText('RSA'),
    ).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /Re-import/ }));
    const report = await screen.findByLabelText('Import report');
    expect(report).toHaveTextContent('1 created · 2 updated · 0 skipped · 1 errors');
    expect(report).toHaveTextContent('bad: Invalid manifest');
  });

  it('empty queue, import failure, list errors', async () => {
    mockApi(
      admin([
        { path: '/author/challenges', body: [] },
        {
          method: 'POST',
          path: '/admin/challenges/import',
          status: 500,
          body: apiError(500, 'Disk error'),
        },
      ]),
    );
    renderApp('/admin/challenges');
    const user = userEvent.setup();
    expect(await screen.findByText('Nothing to review.')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /Re-import/ }));
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('Disk error'));
  });

  it('list errors', async () => {
    mockApi(admin([{ path: '/author/challenges', status: 500, body: apiError(500, 'List down') }]));
    renderApp('/admin/challenges');
    expect(await screen.findByText('List down')).toBeInTheDocument();
  });
});

describe('admin instances and alerts', () => {
  const inst = (over: Record<string, unknown> = {}) => ({
    id: 'i1',
    challengeId: 'c1',
    challengeTitle: 'Web 1',
    status: 'RUNNING',
    host: 'h',
    port: 1,
    connection: 'http://h:1',
    expiresAt: '',
    createdAt: '2026-01-01T00:00:00.000Z',
    error: null,
    team: { id: 't', name: 'pwners', slug: 'pwners' },
    startedBy: { id: 'u', username: 'bob' },
    containerId: 'abc',
    stoppedAt: null,
    ...over,
  });

  it('lists active instances, stops one, toggles to all', async () => {
    const m = mockApi(
      admin([
        {
          path: '/admin/instances',
          reply: (c) => [
            200,
            paged(
              c.query.get('active')
                ? [inst()]
                : [
                    inst(),
                    inst({ id: 'i2', status: 'FAILED', error: 'Image missing', connection: null }),
                  ],
            ),
          ],
        },
        { method: 'DELETE', path: '/admin/instances/i1', status: 204 },
      ]),
    );
    const { router } = renderApp('/admin/instances');
    const user = userEvent.setup();
    expect(await screen.findByText('http://h:1')).toBeInTheDocument();
    expect(screen.getByText(/started by bob/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Stop Web 1 for pwners' }));
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Instance stopped'));
    expect(m.callsTo('DELETE', '/admin/instances/i1')).toHaveLength(1);
    await user.click(screen.getByRole('checkbox', { name: 'Active only' }));
    expect(router.location.search).toBe('?all=1');
    expect(await screen.findByText('Image missing')).toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: /Stop/ })).toHaveLength(1);
    await user.click(screen.getByRole('checkbox', { name: 'Active only' }));
    expect(router.location.search).toBe('');
  });

  it('instance empty/error states and stop failures', async () => {
    mockApi(admin([{ path: '/admin/instances', body: paged([]) }]));
    renderApp('/admin/instances');
    expect(await screen.findByText('No active instances.')).toBeInTheDocument();
  });

  it('instance errors', async () => {
    mockApi(
      admin([
        {
          path: '/admin/instances',
          reply: (c) =>
            c.query.get('active')
              ? [200, paged([inst()])]
              : [500, apiError(500, 'Orchestrator down')],
        },
        {
          method: 'DELETE',
          path: '/admin/instances/i1',
          status: 502,
          body: apiError(502, 'Stop failed'),
        },
      ]),
    );
    renderApp('/admin/instances');
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: /Stop/ }));
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('Stop failed'));
    await user.click(screen.getByRole('checkbox', { name: 'Active only' }));
    expect(await screen.findByText('Orchestrator down')).toBeInTheDocument();
  });

  it('no instances at all', async () => {
    mockApi(admin([{ path: '/admin/instances', body: paged([]) }]));
    renderApp('/admin/instances?all=1');
    expect(await screen.findByText('No instances yet.')).toBeInTheDocument();
  });

  const alert = (over: Record<string, unknown> = {}) => ({
    id: 'a1',
    challenge: { id: 'c', title: 'RSA' },
    ownerTeam: { id: 't1', name: 'pwners' },
    submitterTeam: { id: 't2', name: 'leechers' },
    submitter: { id: 'u9', username: 'mallory', avatarUrl: null },
    createdAt: '2026-01-01T00:00:00.000Z',
    resolvedAt: null,
    ...over,
  });

  it('lists open alerts, resolves them, shows resolved ones', async () => {
    let open = [alert()];
    const m = mockApi(
      admin([
        {
          path: '/admin/flag-share-alerts',
          reply: (c) => [
            200,
            paged(
              c.query.get('resolved') === 'true'
                ? [alert({ id: 'a0', resolvedAt: '2026-01-02T00:00:00.000Z' })]
                : open,
            ),
          ],
        },
        {
          method: 'POST',
          path: '/admin/flag-share-alerts/a1/resolve',
          reply: () => ((open = []), [200, {}]),
        },
      ]),
    );
    const { router } = renderApp('/admin/alerts');
    const user = userEvent.setup();
    const list = await screen.findByRole('list', { name: 'Alerts' });
    expect(list).toHaveTextContent('mallory (leechers) submitted the flag of pwners on RSA');
    expect(m.callsTo('GET', '/admin/flag-share-alerts')[0]!.query.get('resolved')).toBe('false');
    await user.click(within(list).getByRole('button', { name: 'Resolve' }));
    expect(await screen.findByText('No open alerts. 🎉')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Resolved' }));
    expect(router.location.search).toBe('?resolved=1');
    expect(await screen.findByText(/resolved/, { selector: 'p' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Resolve' })).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Open' }));
    expect(router.location.search).toBe('');
  });

  it('alert errors and resolve failures', async () => {
    mockApi(
      admin([
        {
          path: '/admin/flag-share-alerts',
          reply: (c) =>
            c.query.get('resolved') === 'true'
              ? [500, apiError(500, 'Alerts down')]
              : [200, paged([alert()])],
        },
        {
          method: 'POST',
          path: '/admin/flag-share-alerts/a1/resolve',
          status: 404,
          body: apiError(404, 'Alert not found'),
        },
      ]),
    );
    renderApp('/admin/alerts');
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'Resolve' }));
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('Alert not found'));
    await user.click(screen.getByRole('button', { name: 'Resolved' }));
    expect(await screen.findByText('Alerts down')).toBeInTheDocument();
  });

  it('no resolved alerts', async () => {
    mockApi(admin([{ path: '/admin/flag-share-alerts', body: paged([]) }]));
    renderApp('/admin/alerts?resolved=1');
    expect(await screen.findByText('No resolved alerts.')).toBeInTheDocument();
  });
});

describe('admin announcements, config, audit', () => {
  it('sends and deletes announcements', async () => {
    let list = [
      { id: 'an1', title: 'Welcome', body: 'Have fun', createdAt: '2026-01-01T00:00:00.000Z' },
    ];
    const m = mockApi(
      admin([
        { path: '/announcements', reply: () => [200, list] },
        {
          method: 'POST',
          path: '/admin/announcements',
          reply: (c) => (
            (list = [
              {
                id: 'an2',
                ...(c.body as { title: string; body: string }),
                createdAt: '2026-01-02T00:00:00.000Z',
              },
              ...list,
            ]),
            [201, {}]
          ),
        },
        {
          method: 'DELETE',
          path: '/admin/announcements/an1',
          reply: () => ((list = list.filter((a) => a.id !== 'an1')), [204]),
        },
      ]),
    );
    renderApp('/admin/announcements');
    const user = userEvent.setup();
    const form = await screen.findByRole('form', { name: 'New announcement' });
    await user.click(within(form).getByRole('button', { name: 'Send to everyone' }));
    expect(await within(form).findAllByRole('alert')).toHaveLength(2);
    await user.type(within(form).getByLabelText('Title'), 'Hints released');
    await user.type(within(form).getByLabelText('Message'), 'Check the crypto ones');
    await user.click(within(form).getByRole('button', { name: 'Send to everyone' }));
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Announcement sent'));
    expect(m.callsTo('POST', '/admin/announcements')[0]!.body).toEqual({
      title: 'Hints released',
      body: 'Check the crypto ones',
    });
    const items = await screen.findByRole('list', { name: 'Announcements' });
    expect(await within(items).findByText('Hints released')).toBeInTheDocument();
    await user.click(within(items).getByRole('button', { name: 'Delete “Welcome”' }));
    await waitFor(() => expect(within(items).queryByText('Welcome')).toBeNull());
  });

  it('announcement failures', async () => {
    mockApi(
      admin([
        {
          path: '/announcements',
          body: [{ id: 'an1', title: 'Welcome', body: 'x', createdAt: '' }],
        },
        {
          method: 'POST',
          path: '/admin/announcements',
          status: 500,
          body: apiError(500, 'Broadcast failed'),
        },
        {
          method: 'DELETE',
          path: '/admin/announcements/an1',
          status: 404,
          body: apiError(404, 'Gone'),
        },
      ]),
    );
    renderApp('/admin/announcements');
    const user = userEvent.setup();
    const form = await screen.findByRole('form', { name: 'New announcement' });
    await user.type(within(form).getByLabelText('Title'), 't');
    await user.type(within(form).getByLabelText('Message'), 'b');
    await user.click(within(form).getByRole('button', { name: 'Send to everyone' }));
    expect(await within(form).findByText('Broadcast failed')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Delete “Welcome”' }));
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('Gone'));
  });

  it('datetime helpers round-trip local time', () => {
    const iso = '2026-03-01T10:30:00.000Z';
    expect(fromLocalInput(toLocalInput(iso))).toBe(iso);
    expect(toLocalInput(null)).toBe('');
    expect(toLocalInput('nope')).toBe('');
    expect(fromLocalInput('')).toBeNull();
    expect(fromLocalInput('garbage')).toBeNull();
  });

  it('edits the CTF settings with ordering checks', async () => {
    const m = mockApi(
      admin([
        {
          path: '/admin/config',
          body: {
            name: 'FlagHub',
            startsAt: '2026-03-01T10:00:00.000Z',
            endsAt: null,
            freezeAt: null,
            registrationOpen: true,
            maxTeamSize: 4,
          },
        },
        { method: 'PATCH', path: '/admin/config', body: {} },
        { path: '/categories', body: authorCategories },
      ]),
    );
    renderApp('/admin/config');
    const user = userEvent.setup();
    const form = await screen.findByRole('form', { name: 'CTF settings' });
    expect(within(form).getByLabelText('Starts at')).toHaveValue(
      toLocalInput('2026-03-01T10:00:00.000Z'),
    );
    const save = within(form).getByRole('button', { name: 'Save settings' });
    expect(save).toBeDisabled();
    const set = async (label: string, v: string) => {
      const el = within(form).getByLabelText(label);
      await user.clear(el);
      if (v) await user.type(el, v);
    };
    await set('Ends at', '2026-02-01T10:00');
    await set('Scoreboard freeze', '2026-02-15T10:00');
    await user.click(save);
    await waitFor(() =>
      expect(within(form).getByLabelText('Ends at')).toHaveAccessibleDescription(
        'Must be after startsAt',
      ),
    );
    await set('Ends at', '2026-03-02T10:00');
    await set('Scoreboard freeze', '2026-03-03T10:00');
    await user.click(save);
    expect(await within(form).findByText('Must be before endsAt')).toBeInTheDocument();
    await set('Scoreboard freeze', '');
    await set('Max team size', '');
    await user.click(save);
    expect(await within(form).findByText('Required')).toBeInTheDocument();
    await set('Max team size', '5');
    await user.click(within(form).getByRole('checkbox', { name: 'Registration open' }));
    await user.click(save);
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('CTF settings saved'));
    expect(m.callsTo('PATCH', '/admin/config')[0]!.body).toEqual({
      name: 'FlagHub',
      startsAt: '2026-03-01T10:00:00.000Z',
      endsAt: fromLocalInput('2026-03-02T10:00'),
      freezeAt: null,
      registrationOpen: false,
      maxTeamSize: 5,
    });
  });

  it('config load and save errors', async () => {
    mockApi(
      admin([
        { path: '/admin/config', status: 500, body: apiError(500, 'Config down') },
        { path: '/categories', body: [] },
      ]),
    );
    renderApp('/admin/config');
    expect(await screen.findByText('Config down')).toBeInTheDocument();
  });

  it('config save errors land on the form', async () => {
    mockApi(
      admin([
        {
          path: '/admin/config',
          body: {
            name: 'X',
            startsAt: null,
            endsAt: null,
            freezeAt: null,
            registrationOpen: true,
            maxTeamSize: 4,
          },
        },
        { method: 'PATCH', path: '/admin/config', status: 400, body: apiError(400, 'Bad config') },
        { path: '/categories', body: [] },
      ]),
    );
    renderApp('/admin/config');
    const user = userEvent.setup();
    const form = await screen.findByRole('form', { name: 'CTF settings' });
    await user.type(within(form).getByLabelText('Event name'), '2');
    await user.click(within(form).getByRole('button', { name: 'Save settings' }));
    expect(await within(form).findByText('Bad config')).toBeInTheDocument();
  });

  it('manages categories', async () => {
    let cats = [...authorCategories];
    const m = mockApi(
      admin([
        {
          path: '/admin/config',
          body: {
            name: 'X',
            startsAt: null,
            endsAt: null,
            freezeAt: null,
            registrationOpen: true,
            maxTeamSize: 4,
          },
        },
        { path: '/categories', reply: () => [200, cats] },
        {
          method: 'POST',
          path: '/admin/categories',
          reply: (c) => {
            const b = c.body as { slug: string; name: string; color: string; order: number };
            if (b.slug === 'web')
              return [
                409,
                apiError(409, 'Slug taken', {
                  details: [{ path: ['slug'], message: 'Already used' }],
                }),
              ];
            cats = [...cats, { id: 'c3', challengeCount: 0, ...b }];
            return [201, {}];
          },
        },
        {
          method: 'PATCH',
          path: /^\/admin\/categories\//,
          reply: (c) => (
            (cats = cats.map((x) => (c.path.endsWith(x.id) ? { ...x, ...(c.body as object) } : x))),
            [200, {}]
          ),
        },
        {
          method: 'DELETE',
          path: /^\/admin\/categories\//,
          status: 409,
          body: apiError(409, 'Move or delete the challenges of this category first'),
        },
      ]),
    );
    renderApp('/admin/config');
    const user = userEvent.setup();
    const list = await screen.findByRole('list', { name: 'Categories' });
    expect(await within(list).findByText('Web')).toBeInTheDocument();
    const add = screen.getByRole('form', { name: 'New category' });
    await user.type(within(add).getByLabelText('Name'), 'Pwn');
    await user.type(within(add).getByLabelText('Slug'), 'web');
    await user.click(within(add).getByRole('button', { name: 'Add' }));
    expect(await within(add).findByText('Already used')).toBeInTheDocument();
    await user.clear(within(add).getByLabelText('Slug'));
    await user.type(within(add).getByLabelText('Slug'), 'pwn');
    await user.click(within(add).getByRole('button', { name: 'Add' }));
    expect(await within(list).findByText('Pwn')).toBeInTheDocument();
    expect(m.callsTo('POST', '/admin/categories').at(-1)!.body).toEqual({
      name: 'Pwn',
      slug: 'pwn',
      color: '#64748b',
      order: 0,
    });

    await user.click(within(list).getByRole('button', { name: 'Edit Web' }));
    let edit = within(list).getByRole('form', { name: 'Edit Web' });
    await user.click(within(edit).getByRole('button', { name: 'Cancel' }));
    await user.click(within(list).getByRole('button', { name: 'Edit Web' }));
    edit = within(list).getByRole('form', { name: 'Edit Web' });
    await user.clear(within(edit).getByLabelText('Name'));
    await user.type(within(edit).getByLabelText('Name'), 'Web exploitation');
    await user.click(within(edit).getByRole('button', { name: 'Save' }));
    expect(await within(list).findByText('Web exploitation')).toBeInTheDocument();
    expect(toast.success).toHaveBeenCalledWith('Category updated');

    await user.click(within(list).getByRole('button', { name: 'Delete Crypto' }));
    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith(
        'Move or delete the challenges of this category first',
      ),
    );
  });

  it('audit log: filter by action and expand details', async () => {
    const m = mockApi(
      admin([
        {
          path: '/admin/audit-logs',
          body: paged([
            {
              id: 'l1',
              action: 'USER_BAN',
              actor: { id: 'u-1', username: 'alice' },
              targetType: 'User',
              targetId: 'abcdef123456',
              meta: { reason: 'spam' },
              ip: '10.0.0.1',
              createdAt: '2026-01-01T00:00:00.000Z',
            },
            {
              id: 'l2',
              action: 'CTF_CONFIG',
              actor: null,
              targetType: null,
              targetId: null,
              meta: null,
              ip: null,
              createdAt: '2026-01-01T00:00:00.000Z',
            },
          ]),
        },
      ]),
    );
    const { router } = renderApp('/admin/audit');
    const user = userEvent.setup();
    const list = await screen.findByRole('list', { name: 'Audit entries' });
    expect(within(list).getByText('by system')).toBeInTheDocument();
    expect(within(list).getByText('abcdef12')).toBeInTheDocument();
    await user.click(within(list).getByText('Details · 10.0.0.1'));
    expect(within(list).getByText(/"reason": "spam"/)).toBeInTheDocument();
    expect(within(list).getAllByText(/Details/)).toHaveLength(1);
    await user.type(screen.getByLabelText('Action'), 'user_ban');
    await waitFor(() => expect(router.location.search).toBe('?action=USER_BAN'));
    await waitFor(() =>
      expect(m.callsTo('GET', '/admin/audit-logs').at(-1)!.query.get('action')).toBe('USER_BAN'),
    );
    await user.clear(screen.getByLabelText('Action'));
    await waitFor(() => expect(router.location.search).toBe(''));
  });

  it('audit errors', async () => {
    mockApi(admin([{ path: '/admin/audit-logs', status: 500, body: apiError(500, 'Audit down') }]));
    renderApp('/admin/audit');
    expect(await screen.findByText('Audit down')).toBeInTheDocument();
  });
});
