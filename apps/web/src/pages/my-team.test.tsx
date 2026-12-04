import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { toast } from 'sonner';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { teamDetail } from '@/test/fixtures';
import { apiError, FakeSocket, meResponse, mockApi, type MockRoute, renderApp } from '@/test/utils';

vi.mock('sonner', () => ({
  Toaster: () => null,
  toast: Object.assign(vi.fn(), { error: vi.fn(), info: vi.fn(), success: vi.fn() }),
}));

const CAPTAIN = { id: 't-1', name: 'pwners', slug: 'pwners', role: 'CAPTAIN' };
const MEMBER = { ...CAPTAIN, role: 'MEMBER' };

/** /auth/me answers from a mutable holder so a test can change the user's team mid-way. */
function auth(state: { team: unknown; username?: string }): MockRoute[] {
  return [
    { method: 'POST', path: '/auth/refresh', body: { accessToken: 'token-1' } },
    {
      method: 'GET',
      path: '/auth/me',
      reply: () => [200, meResponse({ team: state.team, username: state.username })],
    },
  ];
}

describe('My team: without a team', () => {
  beforeEach(() => vi.clearAllMocks());

  it('creates a team (validated with the shared schema) and switches to the team view', async () => {
    const state = { team: null as unknown };
    const m = mockApi([
      ...auth(state),
      { method: 'GET', path: '/users/me/invites', body: [] },
      {
        method: 'POST',
        path: '/teams',
        reply: (c) => {
          if ((c.body as { name: string }).name === 'taken')
            return [
              409,
              apiError(409, 'Name taken', {
                details: [{ path: ['name'], message: 'This team name is taken' }],
              }),
            ];
          state.team = CAPTAIN;
          return [
            201,
            {
              id: 't-1',
              name: 'pwners',
              slug: 'pwners',
              description: null,
              inviteCode: 'ABCDEFGHJKLM',
            },
          ];
        },
      },
      { path: '/teams/pwners', body: teamDetail() },
      { path: '/teams/t-1/invite-code', body: { inviteCode: 'ABCDEFGHJKLM' } },
      { path: '/teams/t-1/invites', body: [] },
    ]);
    renderApp('/team');
    const user = userEvent.setup();
    const form = await screen.findByRole('form', { name: 'Create a team' });
    await user.click(within(form).getByRole('button', { name: 'Create team' }));
    expect(await within(form).findAllByRole('alert')).not.toHaveLength(0);
    await user.type(within(form).getByLabelText('Team name'), 'taken');
    await user.click(within(form).getByRole('button', { name: 'Create team' }));
    expect(await within(form).findByText('This team name is taken')).toBeInTheDocument();
    await user.clear(within(form).getByLabelText('Team name'));
    await user.type(within(form).getByLabelText('Team name'), 'pwners');
    await user.click(within(form).getByRole('button', { name: 'Create team' }));
    expect(await screen.findByRole('heading', { level: 1, name: 'pwners' })).toBeInTheDocument();
    expect(m.callsTo('POST', '/teams').at(-1)!.body).toEqual({ name: 'pwners' });
    expect(toast.success).toHaveBeenCalledWith('Team pwners created');
  });

  it('joins with a code (normalised to upper case); a bad code is reported on the field', async () => {
    const state = { team: null as unknown };
    const m = mockApi([
      ...auth(state),
      { method: 'GET', path: '/users/me/invites', body: [] },
      {
        method: 'POST',
        path: '/teams/join',
        reply: (c) => {
          if ((c.body as { inviteCode: string }).inviteCode !== 'ABCDEFGHJKLM')
            return [404, apiError(404, 'Invalid invite code')];
          state.team = MEMBER;
          return [200, { id: 't-1', name: 'pwners' }];
        },
      },
      { path: '/teams/pwners', body: teamDetail() },
      { path: '/teams/t-1/invite-code', body: { inviteCode: 'ABCDEFGHJKLM' } },
    ]);
    renderApp('/team');
    const user = userEvent.setup();
    const form = await screen.findByRole('form', { name: 'Join a team' });
    await user.type(within(form).getByLabelText('Invite code'), 'AAAAAAAAAAAA');
    await user.click(within(form).getByRole('button', { name: 'Join team' }));
    expect(await within(form).findByText('Invalid invite code')).toBeInTheDocument();
    await user.clear(within(form).getByLabelText('Invite code'));
    await user.type(within(form).getByLabelText('Invite code'), 'abcdefghjklm');
    await user.click(within(form).getByRole('button', { name: 'Join team' }));
    expect(await screen.findByRole('heading', { level: 1, name: 'pwners' })).toBeInTheDocument();
    expect(m.callsTo('POST', '/teams/join').at(-1)!.body).toEqual({ inviteCode: 'ABCDEFGHJKLM' });
    // Members see the code but cannot rotate it, invite, edit or delete.
    expect(await screen.findByLabelText('Invite code')).toHaveTextContent('ABCDEFGHJKLM');
    expect(screen.queryByRole('button', { name: 'Generate a new code' })).toBeNull();
    expect(screen.queryByRole('form', { name: 'Invite a player' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Delete team' })).toBeNull();
    expect(screen.queryByRole('button', { name: /Remove/ })).toBeNull();
  });

  it('accepts or declines direct invitations', async () => {
    const state = { team: null as unknown };
    let invites = [
      {
        id: 'i1',
        status: 'PENDING',
        expiresAt: '2030-01-01T00:00:00.000Z',
        createdAt: '',
        team: { id: 't-9', name: 'rev', slug: 'rev' },
        invitedBy: { id: 'u9', username: 'carol' },
      },
      {
        id: 'i2',
        status: 'PENDING',
        expiresAt: '2030-01-01T00:00:00.000Z',
        createdAt: '',
        team: { id: 't-1', name: 'pwners', slug: 'pwners' },
        invitedBy: { id: 'u1', username: 'alice' },
      },
    ];
    const m = mockApi([
      ...auth(state),
      { method: 'GET', path: '/users/me/invites', reply: () => [200, invites] },
      {
        method: 'POST',
        path: '/invites/i1/decline',
        reply: () => ((invites = invites.slice(1)), [204]),
      },
      {
        method: 'POST',
        path: '/invites/i2/accept',
        reply: () => ((state.team = MEMBER), [200, { id: 't-1' }]),
      },
      { path: '/teams/pwners', body: teamDetail() },
      { path: '/teams/t-1/invite-code', body: { inviteCode: 'ABCDEFGHJKLM' } },
    ]);
    renderApp('/team');
    const user = userEvent.setup();
    expect(await screen.findByText('rev')).toBeInTheDocument();
    expect(screen.getByText(/invited by carol/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Decline invitation from rev' }));
    await waitFor(() => expect(screen.queryByText('rev')).toBeNull());
    await user.click(screen.getByRole('button', { name: 'Accept' }));
    expect(await screen.findByRole('heading', { level: 1, name: 'pwners' })).toBeInTheDocument();
    expect(m.callsTo('POST', '/invites/i2/accept')).toHaveLength(1);
  });

  it('an expired invitation shows the error and refreshes the list', async () => {
    mockApi([
      ...auth({ team: null }),
      {
        method: 'GET',
        path: '/users/me/invites',
        body: [
          {
            id: 'i1',
            status: 'PENDING',
            expiresAt: '',
            createdAt: '',
            team: { id: 't', name: 'rev', slug: 'rev' },
            invitedBy: { id: 'u', username: 'c' },
          },
        ],
      },
      {
        method: 'POST',
        path: '/invites/i1/accept',
        status: 409,
        body: apiError(409, 'This invitation has expired'),
      },
    ]);
    renderApp('/team');
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'Accept' }));
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('This invitation has expired'));
  });
});

describe('My team: as captain', () => {
  beforeEach(() => vi.clearAllMocks());

  const captainRoutes = (state: { team: unknown }, extra: MockRoute[] = []): MockRoute[] => [
    ...auth(state),
    { path: '/teams/pwners', body: teamDetail() },
    { path: '/teams/t-1/invite-code', body: { inviteCode: 'ABCDEFGHJKLM' } },
    {
      path: '/teams/t-1/invites',
      method: 'GET',
      body: [
        {
          id: 'inv1',
          status: 'PENDING',
          expiresAt: '2030-01-01T00:00:00.000Z',
          createdAt: '',
          user: { id: 'u5', username: 'dave', avatarUrl: null },
        },
      ],
    },
    ...extra,
  ];

  it('shows members with live presence; the captain cannot act on themself', async () => {
    const socket = new FakeSocket();
    mockApi(captainRoutes({ team: CAPTAIN }));
    renderApp('/team', { socket });
    const members = await screen.findByRole('list', { name: 'Members' });
    socket.serverEmit('team:presence', { userId: 'u-2', online: true });
    const bob = within(members).getByText('bob').closest('li')!;
    expect(within(bob).getByText('Online')).toBeInTheDocument();
    const alice = within(members).getByText('alice').closest('li')!;
    expect(within(alice).getByText('Offline')).toBeInTheDocument();
    expect(within(alice).queryByRole('button')).toBeNull();
    expect(within(bob).getByRole('button', { name: 'Remove bob' })).toBeInTheDocument();
  });

  it('kick and captain transfer go through a confirmation', async () => {
    const m = mockApi(
      captainRoutes({ team: CAPTAIN }, [
        { method: 'DELETE', path: '/teams/t-1/members/u-2', status: 204 },
        { method: 'PATCH', path: '/teams/t-1/members/u-2', status: 204 },
      ]),
    );
    renderApp('/team');
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'Make bob captain' }));
    let dlg = await screen.findByRole('alertdialog');
    expect(dlg).toHaveTextContent('Make bob captain?');
    await user.click(within(dlg).getByRole('button', { name: 'Transfer' }));
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('bob is now the captain'));
    expect(m.callsTo('PATCH', '/teams/t-1/members/u-2')[0]!.body).toEqual({ role: 'CAPTAIN' });

    await user.click(screen.getByRole('button', { name: 'Remove bob' }));
    dlg = await screen.findByRole('alertdialog');
    await user.click(within(dlg).getByRole('button', { name: 'Cancel' }));
    expect(m.callsTo('DELETE', '/teams/t-1/members/u-2')).toHaveLength(0);
    await user.click(screen.getByRole('button', { name: 'Remove bob' }));
    await user.click(
      within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Remove' }),
    );
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('bob was removed'));
  });

  it('copies and rotates the invite code', async () => {
    mockApi(
      captainRoutes({ team: CAPTAIN }, [
        {
          method: 'POST',
          path: '/teams/t-1/invite-code/rotate',
          body: { inviteCode: 'ZZZZZZZZZZZZ' },
        },
      ]),
    );
    renderApp('/team');
    const user = userEvent.setup();
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    await user.click(await screen.findByRole('button', { name: 'Copy invite code' }));
    expect(writeText).toHaveBeenCalledWith('ABCDEFGHJKLM');
    await user.click(screen.getByRole('button', { name: 'Generate a new code' }));
    await waitFor(() =>
      expect(screen.getByLabelText('Invite code')).toHaveTextContent('ZZZZZZZZZZZZ'),
    );
  });

  it('invites by username (server errors on the field) and revokes pending invitations', async () => {
    const m = mockApi(
      captainRoutes({ team: CAPTAIN }, [
        {
          method: 'POST',
          path: '/teams/t-1/invites',
          reply: (c) =>
            (c.body as { username: string }).username === 'ghost'
              ? [
                  404,
                  apiError(404, 'User not found', {
                    details: [{ path: ['username'], message: 'No such user' }],
                  }),
                ]
              : [201, {}],
        },
        { method: 'DELETE', path: '/teams/t-1/invites/inv1', status: 204 },
      ]),
    );
    renderApp('/team');
    const user = userEvent.setup();
    const form = await screen.findByRole('form', { name: 'Invite a player' });
    await user.type(within(form).getByLabelText('Username'), 'ghost');
    await user.click(within(form).getByRole('button', { name: 'Invite' }));
    expect(await within(form).findByText('No such user')).toBeInTheDocument();
    await user.clear(within(form).getByLabelText('Username'));
    await user.type(within(form).getByLabelText('Username'), 'carol');
    await user.click(within(form).getByRole('button', { name: 'Invite' }));
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Invitation sent to carol'));
    expect(await screen.findByText('dave')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Revoke invitation for dave' }));
    await waitFor(() => expect(m.callsTo('DELETE', '/teams/t-1/invites/inv1')).toHaveLength(1));
  });

  it('edits settings and deletes the team after confirmation', async () => {
    const state = { team: CAPTAIN as unknown };
    const m = mockApi(
      captainRoutes(state, [
        { method: 'PATCH', path: '/teams/t-1', body: {} },
        { method: 'DELETE', path: '/teams/t-1', reply: () => ((state.team = null), [204]) },
        { method: 'GET', path: '/users/me/invites', body: [] },
      ]),
    );
    renderApp('/team');
    const user = userEvent.setup();
    const form = await screen.findByRole('form', { name: 'Team settings' });
    const save = within(form).getByRole('button', { name: 'Save' });
    expect(save).toBeDisabled();
    await user.clear(within(form).getByLabelText('Description'));
    await user.click(save);
    await waitFor(() =>
      expect(m.callsTo('PATCH', '/teams/t-1')[0]!.body).toEqual({
        name: 'pwners',
        description: null,
      }),
    );

    await user.click(screen.getByRole('button', { name: 'Delete team' }));
    const dlg = await screen.findByRole('alertdialog');
    expect(dlg).toHaveTextContent('Delete pwners?');
    await user.click(within(dlg).getByRole('button', { name: 'Delete team' }));
    expect(await screen.findByRole('form', { name: 'Create a team' })).toBeInTheDocument();
  });

  it('leaving explains what happens; failures are toasted', async () => {
    mockApi(
      captainRoutes({ team: CAPTAIN }, [
        {
          method: 'DELETE',
          path: '/teams/t-1/members/u-1',
          status: 409,
          body: apiError(409, 'Nope'),
        },
      ]),
    );
    renderApp('/team');
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'Leave team' }));
    const dlg = await screen.findByRole('alertdialog');
    expect(dlg).toHaveTextContent('Captaincy passes to the longest-standing member.');
    await user.click(within(dlg).getByRole('button', { name: 'Leave' }));
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('Nope'));
  });

  it('the last member is warned that leaving deletes the team; a member is told solves stay', async () => {
    mockApi([...captainRoutes({ team: MEMBER }), { path: '/teams/pwners', body: teamDetail() }]);
    renderApp('/team');
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'Leave team' }));
    expect(await screen.findByRole('alertdialog')).toHaveTextContent(
      'Your solves stay with the team.',
    );
  });

  it('solo team: leaving deletes it', async () => {
    mockApi([
      ...captainRoutes({ team: CAPTAIN }),
      { path: '/teams/pwners', body: teamDetail({ members: [teamDetail().members[0]] }) },
    ]);
    renderApp('/team');
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'Leave team' }));
    expect(await screen.findByRole('alertdialog')).toHaveTextContent(
      'You are the last member: the team is deleted.',
    );
  });

  it('a team load error is shown', async () => {
    mockApi([
      ...auth({ team: CAPTAIN }),
      { path: '/teams/pwners', status: 500, body: apiError(500, 'Team down') },
    ]);
    renderApp('/team');
    expect(await screen.findByText('Team down')).toBeInTheDocument();
  });

  it('being kicked (WS team:member) drops back to the create/join view', async () => {
    const state = { team: MEMBER as unknown };
    const socket = new FakeSocket();
    mockApi([...captainRoutes(state), { method: 'GET', path: '/users/me/invites', body: [] }]);
    renderApp('/team', { socket });
    await screen.findByRole('heading', { level: 1, name: 'pwners' });
    state.team = null;
    socket.serverEmit('team:member', { event: 'kicked', user: { id: 'u-1', username: 'alice' } });
    expect(await screen.findByRole('form', { name: 'Create a team' })).toBeInTheDocument();
  });
});
