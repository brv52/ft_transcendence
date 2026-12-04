import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { toast } from 'sonner';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { notification, TEAM } from '@/test/fixtures';
import { apiError, ctfStatus, FakeSocket, mockApi, renderApp, signedIn } from '@/test/utils';

vi.mock('sonner', () => ({
  Toaster: () => null,
  toast: Object.assign(vi.fn(), { error: vi.fn(), info: vi.fn(), success: vi.fn() }),
}));
vi.mock('@/lib/confetti', () => ({ confetti: vi.fn() }));

const page = (items: unknown[], unread: number, total = items.length) => ({
  items,
  page: 1,
  pageSize: 20,
  total,
  unread,
});

describe('Notifications', () => {
  beforeEach(() => vi.clearAllMocks());

  it('the bell shows the unread count and follows notification:new live', async () => {
    let unread = 2;
    const socket = new FakeSocket();
    mockApi([...signedIn(), { path: '/notifications', reply: () => [200, page([], unread)] }]);
    renderApp('/', { socket });
    expect(await screen.findByRole('link', { name: 'Notifications, 2 unread' })).toHaveAttribute(
      'href',
      '/notifications',
    );
    unread = 150;
    socket.serverEmit('notification:new', notification('SYSTEM', {}));
    const bell = await screen.findByRole('link', { name: 'Notifications, 150 unread' });
    expect(bell).toHaveTextContent('99+');
  });

  it('lists notifications with text and links; marks one read; marks all read', async () => {
    let items = [
      notification('TEAM_JOIN', { username: 'bob' }),
      notification('FIRST_BLOOD', { title: 'RSA' }, { readAt: '2026-01-01T00:00:00.000Z' }),
      notification('ACHIEVEMENT', { name: 'Purist' }),
    ];
    const unreadCount = () => items.filter((n) => !n.readAt).length;
    const m = mockApi([
      ...signedIn(),
      {
        path: '/notifications',
        reply: (c) => [
          200,
          page(c.query.get('unread') ? items.filter((n) => !n.readAt) : items, unreadCount()),
        ],
      },
      {
        method: 'POST',
        path: /^\/notifications\/[^/]+\/read$/,
        reply: (c) => (
          (items = items.map((n) => (c.path.includes(n.id) ? { ...n, readAt: 'x' } : n))),
          [200, {}]
        ),
      },
      {
        method: 'POST',
        path: '/notifications/read-all',
        reply: () => ((items = items.map((n) => ({ ...n, readAt: 'x' }))), [200, { updated: 1 }]),
      },
    ]);
    const { router } = renderApp('/notifications');
    const list = await screen.findByRole('list', { name: 'Notifications' });
    expect(within(list).getByRole('link', { name: 'bob joined your team' })).toHaveAttribute(
      'href',
      '/team',
    );
    expect(within(list).getByRole('link', { name: 'First blood on RSA!' })).toHaveAttribute(
      'href',
      '/scoreboard',
    );
    expect(within(list).getByText('Achievement unlocked: Purist')).toBeInTheDocument();
    expect(within(list).getAllByText('(unread)')).toHaveLength(2);

    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Mark “bob joined your team” as read' }));
    await waitFor(() => expect(within(list).getAllByText('(unread)')).toHaveLength(1));

    await user.click(screen.getByRole('button', { name: /Unread/ }));
    expect(router.location.search).toBe('?filter=unread');
    await waitFor(() => expect(screen.getAllByRole('listitem')).toHaveLength(1));
    await user.click(screen.getByRole('button', { name: /Mark all read/ }));
    expect(await screen.findByText('Nothing unread.')).toBeInTheDocument();
    expect(m.callsTo('POST', '/notifications/read-all')).toHaveLength(1);
    expect(screen.getByRole('button', { name: /Mark all read/ })).toBeDisabled();
    await user.click(screen.getByRole('button', { name: 'All' }));
    expect(router.location.search).toBe('');
  });

  it('empty inbox, failures, and announcements', async () => {
    mockApi([
      ...signedIn(),
      { path: '/notifications', body: page([], 0) },
      {
        path: '/announcements',
        body: [
          {
            id: 'a1',
            title: 'Hint drop',
            body: 'Line 1\nLine 2',
            createdAt: '2026-01-01T00:00:00.000Z',
          },
        ],
      },
    ]);
    renderApp('/notifications');
    expect(await screen.findByText('No notifications yet.')).toBeInTheDocument();
    expect(await screen.findByText('Hint drop')).toBeInTheDocument();
  });

  it('shows list errors; failed mutations toast', async () => {
    mockApi([
      ...signedIn(),
      {
        path: '/notifications',
        reply: (c) =>
          c.query.get('pageSize') === '1' ? [200, page([], 1)] : [500, apiError(500, 'Inbox down')],
      },
    ]);
    renderApp('/notifications');
    expect(await screen.findByText('Inbox down')).toBeInTheDocument();
  });

  it('a failing mark-read is toasted', async () => {
    mockApi([
      ...signedIn(),
      { path: '/notifications', body: page([notification('SYSTEM', { message: 'Hello' })], 1) },
      { method: 'POST', path: /read/, status: 500, body: apiError(500, 'Nope') },
    ]);
    renderApp('/notifications');
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'Mark “Hello” as read' }));
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('Nope'));
    await user.click(screen.getByRole('button', { name: /Mark all read/ }));
    await waitFor(() => expect(toast.error).toHaveBeenCalledTimes(2));
  });
});

describe('Home announcements and first-blood celebration', () => {
  beforeEach(() => vi.clearAllMocks());

  it('the home page shows the latest three announcements', async () => {
    mockApi([
      { path: '/ctf', body: ctfStatus() },
      {
        path: '/announcements',
        body: [1, 2, 3, 4].map((i) => ({
          id: `a${i}`,
          title: `News ${i}`,
          body: 'b',
          createdAt: '2026-01-01T00:00:00.000Z',
        })),
      },
    ]);
    renderApp('/');
    expect(await screen.findByText('News 3')).toBeInTheDocument();
    expect(screen.queryByText('News 4')).toBeNull();
  });

  it('confetti only for my own team first blood', async () => {
    const { confetti } = await import('@/lib/confetti');
    const socket = new FakeSocket();
    mockApi(signedIn({ team: TEAM }));
    renderApp('/', { socket });
    await screen.findByRole('button', { name: 'Account menu' });
    const solve = (teamName: string, firstBlood: boolean) =>
      socket.serverEmit('solve:new', {
        challengeId: 'c',
        challengeTitle: 'RSA',
        teamName,
        username: 'bob',
        firstBlood,
        at: '',
      });
    solve('rev', true);
    solve('pwners', false);
    expect(confetti).not.toHaveBeenCalled();
    solve('pwners', true);
    expect(confetti).toHaveBeenCalledTimes(1);
    expect(toast.success).toHaveBeenCalledWith('First blood on RSA!', { description: 'by bob' });
  });
});
