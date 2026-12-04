import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { toast } from 'sonner';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { deviceLabel } from '@/lib/device';
import { teamDetail } from '@/test/fixtures';
import { apiError, meResponse, mockApi, type MockRoute, renderApp } from '@/test/utils';
import { installFakeXhr, pngFile } from '@/test/xhr';

vi.mock('sonner', () => ({
  Toaster: () => null,
  toast: Object.assign(vi.fn(), { error: vi.fn(), info: vi.fn(), success: vi.fn() }),
}));

type MeOver = NonNullable<Parameters<typeof meResponse>[0]>;
/** /auth/me reads a mutable holder so a test can observe reloadMe() picking up changes. */
function auth(state: { me: MeOver }): MockRoute[] {
  return [
    { method: 'POST', path: '/auth/refresh', body: { accessToken: 'token-1' } },
    { method: 'GET', path: '/auth/me', reply: () => [200, meResponse(state.me)] },
  ];
}

beforeEach(() => {
  vi.clearAllMocks();
  URL.createObjectURL = vi.fn(() => 'blob:preview');
  URL.revokeObjectURL = vi.fn();
});
afterEach(() => vi.unstubAllGlobals());

describe('Settings shell', () => {
  it('/settings redirects to the profile tab; tabs navigate', async () => {
    mockApi(auth({ me: {} }));
    const { router } = renderApp('/settings');
    await screen.findByRole('form', { name: 'Profile' });
    expect(router.location.pathname).toBe('/settings/profile');
    await userEvent.setup().click(screen.getByRole('link', { name: 'Account' }));
    expect(await screen.findByRole('form', { name: 'Delete account' })).toBeInTheDocument();
  });

  it('guests are sent to login', async () => {
    mockApi([]);
    const { router } = renderApp('/settings/security');
    await waitFor(() => expect(router.location.pathname).toBe('/login'));
  });
});

describe('Profile settings', () => {
  it('saves only changed fields, maps empty to null and reloads me', async () => {
    const state = { me: { bio: 'old bio', country: 'FR' } as MeOver };
    const m = mockApi([
      ...auth(state),
      {
        method: 'PATCH',
        path: '/users/me',
        reply: (c) => {
          const b = c.body as Record<string, unknown>;
          if (b.username === 'taken')
            return [
              409,
              apiError(409, 'Taken', {
                details: [{ path: ['username'], message: 'Username is taken' }],
              }),
            ];
          state.me = {
            ...state.me,
            username: (b.username as string) ?? 'alice',
            bio: (b.bio as string | null) ?? state.me.bio,
          };
          return [200, {}];
        },
      },
    ]);
    renderApp('/settings/profile');
    const user = userEvent.setup();
    const form = await screen.findByRole('form', { name: 'Profile' });
    const save = within(form).getByRole('button', { name: 'Save profile' });
    expect(save).toBeDisabled();
    expect(within(form).getByText('7/280')).toBeInTheDocument();
    expect(within(form).getByText(/alice@example.com/)).toBeInTheDocument();

    await user.clear(within(form).getByLabelText('Country (2-letter code)'));
    await user.type(within(form).getByLabelText('Country (2-letter code)'), '1x');
    await user.click(save);
    expect(await within(form).findByText('ISO 3166-1 alpha-2 code')).toBeInTheDocument();

    await user.clear(within(form).getByLabelText('Country (2-letter code)'));
    await user.clear(within(form).getByLabelText('Username'));
    await user.type(within(form).getByLabelText('Username'), 'taken');
    await user.click(save);
    expect(await within(form).findByText('Username is taken')).toBeInTheDocument();

    await user.clear(within(form).getByLabelText('Username'));
    await user.type(within(form).getByLabelText('Username'), 'alice2');
    await user.clear(within(form).getByLabelText('Bio'));
    await user.click(save);
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Profile saved'));
    expect(m.callsTo('PATCH', '/users/me').at(-1)!.body).toEqual({
      username: 'alice2',
      bio: null,
      country: null,
    });
    await waitFor(() => expect(m.callsTo('GET', '/auth/me').length).toBeGreaterThan(1));
  });

  it('uploads an avatar with progress and preview, then removes it', async () => {
    const state = { me: {} as MeOver };
    const X = installFakeXhr(() => 'hold');
    const m = mockApi([
      ...auth(state),
      { method: 'DELETE', path: '/users/me/avatar', reply: () => ((state.me = {}), [204]) },
    ]);
    renderApp('/settings/profile');
    const user = userEvent.setup({ applyAccept: false });
    const input = await screen.findByLabelText('Choose an image');
    expect(input).toHaveAttribute('accept', 'image/png,image/jpeg,image/webp');

    await user.upload(input, new File(['x'], 'a.gif', { type: 'image/gif' }));
    expect(
      await screen.findByText('This file type is not allowed. Allowed: PNG, JPG, WEBP.'),
    ).toBeInTheDocument();
    expect(X.requests).toHaveLength(0);

    await user.upload(input, pngFile());
    const bar = await screen.findByRole('progressbar', { name: 'Uploading me.png' });
    expect(screen.getByAltText('Preview')).toHaveAttribute('src', 'blob:preview');
    expect(screen.queryByText(/not allowed/)).toBeNull();
    const req = X.requests[0]!;
    expect(req.method).toBe('PUT');
    expect(req.url).toBe('/api/v1/users/me/avatar');
    act(() => req.xhr.progress(3, 4));
    expect(bar).toHaveAttribute('aria-valuenow', '75');
    state.me = { avatarUrl: '/api/v1/files/new' };
    act(() => req.xhr.respond(200, { avatarUrl: '/api/v1/files/new' }));
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Avatar updated'));
    await user.click(await screen.findByRole('button', { name: 'Remove' }));
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Avatar removed'));
    expect(m.callsTo('DELETE', '/users/me/avatar')).toHaveLength(1);
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Remove' })).toBeNull());
  });

  it('upload errors are shown; cancelling is silent; drops work; removal errors toast', async () => {
    const X = installFakeXhr(() => 'hold');
    mockApi([
      ...auth({ me: { avatarUrl: '/api/v1/files/a' } }),
      {
        method: 'DELETE',
        path: '/users/me/avatar',
        status: 500,
        body: apiError(500, 'Storage down'),
      },
    ]);
    renderApp('/settings/profile');
    const user = userEvent.setup();
    const input = await screen.findByLabelText('Choose an image');
    await user.upload(input, pngFile());
    await screen.findByRole('progressbar', { name: /Uploading/ });
    act(() => X.requests[0]!.xhr.respond(400, apiError(400, 'Not a real image')));
    expect(await screen.findByText('Not a real image')).toBeInTheDocument();

    const zone = screen.getByTestId('dropzone');
    fireEvent.dragOver(zone);
    fireEvent.dragLeave(zone);
    fireEvent.drop(zone, { dataTransfer: { files: [pngFile('dropped.png')] } });
    await screen.findByRole('progressbar', { name: 'Uploading dropped.png' });
    await user.click(screen.getByRole('button', { name: 'Cancel upload' }));
    await waitFor(() =>
      expect(screen.queryByRole('progressbar', { name: /Uploading/ })).toBeNull(),
    );
    expect(screen.queryByRole('alert')).toBeNull();

    await user.click(screen.getByRole('button', { name: 'Remove' }));
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('Storage down'));
  });
});

describe('Security settings: 2FA', () => {
  const setup = {
    otpauthUrl: 'otpauth://totp/x',
    qrDataUrl: 'data:image/png;base64,AAAA',
    secret: 'JBSWY3DPEHPK3PXP',
  };
  const codes = ['AAAA-1111', 'BBBB-2222'];

  it('setup wizard: QR + secret → code → recovery codes that must be acknowledged', async () => {
    const state = { me: {} as MeOver };
    const m = mockApi([
      ...auth(state),
      { path: '/auth/sessions', body: [] },
      { method: 'POST', path: '/auth/2fa/setup', body: setup },
      {
        method: 'POST',
        path: '/auth/2fa/enable',
        reply: (c) => {
          if ((c.body as { code: string }).code !== '123456')
            return [400, apiError(400, 'Invalid code')];
          state.me = { totpEnabled: true };
          return [200, { recoveryCodes: codes }];
        },
      },
    ]);
    renderApp('/settings/security');
    const user = userEvent.setup();
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    expect(await screen.findByText('Off')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Set up 2FA' }));
    expect(await screen.findByAltText('QR code for your authenticator app')).toHaveAttribute(
      'src',
      setup.qrDataUrl,
    );
    expect(screen.getByLabelText('Secret key')).toHaveTextContent(setup.secret);
    await user.click(screen.getByRole('button', { name: 'Copy secret key' }));
    expect(writeText).toHaveBeenCalledWith(setup.secret);

    const form = screen.getByRole('form', { name: 'Enable 2FA' });
    await user.type(within(form).getByLabelText('6-digit code from your app'), '12');
    await user.click(within(form).getByRole('button', { name: 'Enable 2FA' }));
    expect(await within(form).findByText('Enter the 6-digit code')).toBeInTheDocument();
    await user.clear(within(form).getByLabelText('6-digit code from your app'));
    await user.type(within(form).getByLabelText('6-digit code from your app'), '000000');
    await user.click(within(form).getByRole('button', { name: 'Enable 2FA' }));
    expect(await within(form).findByText('Invalid code')).toBeInTheDocument();
    await user.clear(within(form).getByLabelText('6-digit code from your app'));
    await user.type(within(form).getByLabelText('6-digit code from your app'), '123456');
    await user.click(within(form).getByRole('button', { name: 'Enable 2FA' }));

    const list = await screen.findByRole('list', { name: 'Recovery codes' });
    expect(
      within(list)
        .getAllByRole('listitem')
        .map((l) => l.textContent),
    ).toEqual(codes);
    await user.click(screen.getByRole('button', { name: 'Copy recovery codes' }));
    expect(writeText).toHaveBeenLastCalledWith('AAAA-1111\nBBBB-2222');
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    await user.click(screen.getByRole('button', { name: 'Download' }));
    expect(click).toHaveBeenCalled();
    const done = screen.getByRole('button', { name: 'Done' });
    expect(done).toBeDisabled();
    await user.click(screen.getByRole('checkbox', { name: 'I have saved my recovery codes' }));
    await user.click(done);
    expect(await screen.findByText('On')).toBeInTheDocument();
    expect(screen.queryByRole('list', { name: 'Recovery codes' })).toBeNull();
    expect(m.callsTo('POST', '/auth/2fa/enable')).toHaveLength(2);
  });

  it('a failing setup toasts; cancel returns to the start', async () => {
    mockApi([
      ...auth({ me: {} }),
      { path: '/auth/sessions', body: [] },
      { method: 'POST', path: '/auth/2fa/setup', status: 409, body: apiError(409, 'Already on') },
    ]);
    renderApp('/settings/security');
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'Set up 2FA' }));
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('Already on'));
  });

  it('when enabled: regenerate codes and disable with password + code', async () => {
    const state = { me: { totpEnabled: true } as MeOver };
    const m = mockApi([
      ...auth(state),
      { path: '/auth/sessions', body: [] },
      { method: 'POST', path: '/auth/2fa/recovery-codes', body: { recoveryCodes: ['CCCC-3333'] } },
      {
        method: 'POST',
        path: '/auth/2fa/disable',
        reply: (c) => {
          if ((c.body as { password: string }).password !== 'right')
            return [
              400,
              apiError(400, 'Bad', {
                details: [{ path: ['password'], message: 'Invalid password' }],
              }),
            ];
          state.me = {};
          return [204];
        },
      },
    ]);
    renderApp('/settings/security');
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'New recovery codes' }));
    let form = screen.getByRole('form', { name: 'Generate new codes' });
    await user.click(within(form).getByRole('button', { name: 'Cancel' }));
    await user.click(screen.getByRole('button', { name: 'New recovery codes' }));
    form = screen.getByRole('form', { name: 'Generate new codes' });
    await user.type(within(form).getByLabelText('6-digit code from your app'), '654321');
    await user.click(within(form).getByRole('button', { name: 'Generate new codes' }));
    expect(await screen.findByText('CCCC-3333')).toBeInTheDocument();
    expect(m.callsTo('POST', '/auth/2fa/recovery-codes')[0]!.body).toEqual({ code: '654321' });
    await user.click(screen.getByRole('checkbox'));
    await user.click(screen.getByRole('button', { name: 'Done' }));

    await user.click(screen.getByRole('button', { name: 'Disable' }));
    form = screen.getByRole('form', { name: 'Disable two-factor authentication' });
    await user.type(within(form).getByLabelText('Password'), 'wrong');
    await user.type(within(form).getByLabelText('6-digit code from your app'), '111111');
    await user.click(within(form).getByRole('button', { name: 'Disable 2FA' }));
    expect(await within(form).findByText('Invalid password')).toBeInTheDocument();
    await user.clear(within(form).getByLabelText('Password'));
    await user.type(within(form).getByLabelText('Password'), 'right');
    await user.click(within(form).getByRole('button', { name: 'Disable 2FA' }));
    expect(await screen.findByRole('button', { name: 'Set up 2FA' })).toBeInTheDocument();
    expect(toast.success).toHaveBeenCalledWith('Two-factor authentication disabled');
  });

  it('disable can be cancelled', async () => {
    mockApi([...auth({ me: { totpEnabled: true } }), { path: '/auth/sessions', body: [] }]);
    renderApp('/settings/security');
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'Disable' }));
    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.getByRole('button', { name: 'Disable' })).toBeInTheDocument();
  });
});

describe('Security settings: password and sessions', () => {
  it('validates (confirm, differs) and changes the password', async () => {
    const m = mockApi([
      ...auth({ me: {} }),
      { path: '/auth/sessions', body: [] },
      {
        method: 'POST',
        path: '/auth/password',
        reply: (c) =>
          (c.body as { currentPassword: string }).currentPassword === 'bad'
            ? [
                400,
                apiError(400, 'Bad', {
                  details: [
                    { path: ['currentPassword'], message: 'Current password is incorrect' },
                  ],
                }),
              ]
            : [204],
      },
    ]);
    renderApp('/settings/security');
    const user = userEvent.setup();
    const form = await screen.findByRole('form', { name: 'Change password' });
    const type = async (label: string, v: string) => {
      await user.clear(within(form).getByLabelText(label));
      await user.type(within(form).getByLabelText(label), v);
    };
    await type('Current password', 'Same-pass-123');
    await type('New password', 'Same-pass-123');
    await type('Confirm new password', 'Other-pass-123');
    await user.click(within(form).getByRole('button', { name: 'Change password' }));
    expect(
      await within(form).findByText('New password must differ from the current one'),
    ).toBeInTheDocument();
    expect(within(form).getByText('Passwords do not match')).toBeInTheDocument();
    await type('Current password', 'bad');
    await type('New password', 'New-pass-12345');
    await type('Confirm new password', 'New-pass-12345');
    await user.click(within(form).getByRole('button', { name: 'Change password' }));
    expect(await within(form).findByText('Current password is incorrect')).toBeInTheDocument();
    await type('Current password', 'Old-pass-12345');
    await user.click(within(form).getByRole('button', { name: 'Change password' }));
    await waitFor(() =>
      expect(toast.success).toHaveBeenCalledWith('Password changed', {
        description: 'Your other sessions were signed out.',
      }),
    );
    expect(m.callsTo('POST', '/auth/password').at(-1)!.body).toEqual({
      currentPassword: 'Old-pass-12345',
      newPassword: 'New-pass-12345',
    });
    expect(within(form).getByLabelText('Current password')).toHaveValue('');
  });

  it('lists sessions, marks this device and signs out others', async () => {
    let sessions = [
      {
        id: 's1',
        userAgent: 'Mozilla/5.0 (X11; Linux x86_64) Chrome/130.0 Safari/537.36',
        ip: '10.0.0.1',
        createdAt: '2026-01-01T00:00:00.000Z',
        current: true,
      },
      {
        id: 's2',
        userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) Safari/604.1',
        ip: null,
        createdAt: '2026-01-02T00:00:00.000Z',
        current: false,
      },
    ];
    const m = mockApi([
      ...auth({ me: {} }),
      { path: '/auth/sessions', reply: () => [200, sessions] },
      {
        method: 'DELETE',
        path: '/auth/sessions/s2',
        reply: () => ((sessions = sessions.slice(0, 1)), [204]),
      },
    ]);
    renderApp('/settings/security');
    const list = await screen.findByRole('list', { name: 'Sessions' });
    expect(within(list).getByText('Chrome on Linux')).toBeInTheDocument();
    expect(within(list).getByText('This device')).toBeInTheDocument();
    expect(within(list).getByText(/unknown IP/)).toBeInTheDocument();
    expect(within(list).getAllByRole('button')).toHaveLength(1);
    await userEvent
      .setup()
      .click(within(list).getByRole('button', { name: 'Sign out Safari on iOS' }));
    await waitFor(() => expect(within(list).getAllByRole('listitem')).toHaveLength(1));
    expect(m.callsTo('DELETE', '/auth/sessions/s2')).toHaveLength(1);
    expect(toast.success).toHaveBeenCalledWith('Session signed out');
  });

  it('session errors', async () => {
    mockApi([
      ...auth({ me: {} }),
      { path: '/auth/sessions', status: 500, body: apiError(500, 'Sessions down') },
    ]);
    renderApp('/settings/security');
    expect(await screen.findByText('Sessions down')).toBeInTheDocument();
  });

  it('revoke failures toast', async () => {
    mockApi([
      ...auth({ me: {} }),
      {
        path: '/auth/sessions',
        body: [{ id: 's2', userAgent: null, ip: '1.1.1.1', createdAt: '', current: false }],
      },
      {
        method: 'DELETE',
        path: '/auth/sessions/s2',
        status: 404,
        body: apiError(404, 'Session not found'),
      },
    ]);
    renderApp('/settings/security');
    await userEvent
      .setup()
      .click(await screen.findByRole('button', { name: 'Sign out Unknown device' }));
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('Session not found'));
  });
});

describe('deviceLabel', () => {
  it.each([
    [null, 'Unknown device'],
    ['Mozilla/5.0 (Windows NT 10.0) Chrome/130 Safari/537 Edg/130', 'Edge on Windows'],
    ['Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0) Gecko Firefox/131.0', 'Firefox on macOS'],
    ['Mozilla/5.0 (Linux; Android 14) Chrome/130 Mobile Safari/537', 'Chrome on Android'],
    ['curl/8.5.0', 'curl/8.5.0'],
    ['Mozilla/5.0 (Windows NT 10.0) SomeBot', 'Windows'],
    ['Safari/604.1', 'Safari'],
  ])('%s → %s', (ua, label) => expect(deviceLabel(ua)).toBe(label));
});

describe('Account deletion', () => {
  it('requires the password and a confirmation, then signs out locally', async () => {
    const m = mockApi([
      ...auth({ me: { team: { id: 't-1', name: 'pwners', slug: 'pwners', role: 'CAPTAIN' } } }),
      {
        method: 'DELETE',
        path: '/users/me',
        reply: (c) =>
          (c.body as { password: string }).password === 'nope'
            ? [
                400,
                apiError(400, 'Bad', {
                  details: [{ path: ['password'], message: 'Invalid password' }],
                }),
              ]
            : [204],
      },
    ]);
    const { router } = renderApp('/settings/account');
    const user = userEvent.setup();
    expect(await screen.findByText(/Captaincy passes to another member/)).toBeInTheDocument();
    const form = screen.getByRole('form', { name: 'Delete account' });
    await user.click(within(form).getByRole('button', { name: 'Delete my account' }));
    expect(await within(form).findAllByRole('alert')).not.toHaveLength(0);
    expect(screen.queryByRole('alertdialog')).toBeNull();

    await user.type(within(form).getByLabelText('Confirm with your password'), 'nope');
    await user.click(within(form).getByRole('button', { name: 'Delete my account' }));
    let dlg = await screen.findByRole('alertdialog');
    await user.click(within(dlg).getByRole('button', { name: 'Cancel' }));
    expect(m.callsTo('DELETE', '/users/me')).toHaveLength(0);
    await user.click(within(form).getByRole('button', { name: 'Delete my account' }));
    dlg = await screen.findByRole('alertdialog');
    await user.click(within(dlg).getByRole('button', { name: 'Delete account' }));
    expect(await within(form).findByText('Invalid password')).toBeInTheDocument();

    await user.clear(within(form).getByLabelText('Confirm with your password'));
    await user.type(within(form).getByLabelText('Confirm with your password'), 'right');
    await user.click(within(form).getByRole('button', { name: 'Delete my account' }));
    await user.click(
      within(await screen.findByRole('alertdialog')).getByRole('button', {
        name: 'Delete account',
      }),
    );
    await waitFor(() => expect(router.location.pathname).toBe('/'));
    expect(toast.success).toHaveBeenCalledWith('Your account was deleted');
    expect(m.callsTo('DELETE', '/users/me').at(-1)!.body).toEqual({ password: 'right' });
    expect(await screen.findByRole('link', { name: 'Log in' })).toBeInTheDocument();
  });
});

describe('Team avatar', () => {
  it('captains upload the team avatar from team settings', async () => {
    const X = installFakeXhr(() => ({ status: 200, body: { avatarUrl: '/api/v1/files/t' } }));
    mockApi([
      ...auth({ me: { team: { id: 't-1', name: 'pwners', slug: 'pwners', role: 'CAPTAIN' } } }),
      { path: '/teams/pwners', body: teamDetail() },
      { path: '/teams/t-1/invite-code', body: { inviteCode: 'ABCDEFGHJKLM' } },
      { path: '/teams/t-1/invites', body: [] },
    ]);
    renderApp('/team');
    const user = userEvent.setup();
    await user.upload(await screen.findByLabelText('Choose an image'), pngFile('logo.png'));
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Avatar updated'));
    expect(X.requests[0]!.url).toBe('/api/v1/teams/t-1/avatar');
  });
});
