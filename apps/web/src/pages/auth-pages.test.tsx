import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { apiError, meResponse, mockApi, renderApp, signedIn } from '@/test/utils';

const session = { accessToken: 'tok', user: meResponse().user };

describe('Login page', () => {
  it('validates on the client with the shared schema before calling the API', async () => {
    const m = mockApi();
    renderApp('/login');
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'Log in' }));
    expect(await screen.findAllByRole('alert')).not.toHaveLength(0);
    expect(screen.getByLabelText('Username or email')).toHaveAttribute('aria-invalid', 'true');
    expect(m.callsTo('POST', '/auth/login')).toHaveLength(0);
  });

  it('logs in and goes to ?next', async () => {
    const m = mockApi([
      { method: 'POST', path: '/auth/login', body: session },
      { method: 'GET', path: '/auth/me', body: meResponse() },
    ]);
    const { router } = renderApp('/login?next=%2Fprivacy');
    const user = userEvent.setup();
    await user.type(await screen.findByLabelText('Username or email'), 'alice');
    await user.type(screen.getByLabelText('Password'), 'Sup3rSecret!');
    await user.click(screen.getByRole('button', { name: 'Log in' }));
    await waitFor(() => expect(router.location.pathname).toBe('/privacy'));
    expect(m.callsTo('POST', '/auth/login')[0]!.body).toEqual({
      login: 'alice',
      password: 'Sup3rSecret!',
    });
  });

  it('shows the server error (wrong credentials) without leaving the page', async () => {
    mockApi([
      {
        method: 'POST',
        path: '/auth/login',
        status: 401,
        body: apiError(401, 'Invalid credentials', { code: 'UNAUTHORIZED' }),
      },
    ]);
    renderApp('/login');
    const user = userEvent.setup();
    await user.type(await screen.findByLabelText('Username or email'), 'alice');
    await user.type(screen.getByLabelText('Password'), 'nope');
    await user.click(screen.getByRole('button', { name: 'Log in' }));
    expect(await screen.findByText('Invalid credentials')).toBeInTheDocument();
  });

  it('a 2FA account continues to the second step with the token in router state (not the URL)', async () => {
    mockApi([
      { method: 'POST', path: '/auth/login', body: { mfaRequired: true, mfaToken: 'secret-mfa' } },
      {
        method: 'POST',
        path: '/auth/2fa/verify',
        reply: (c) =>
          (c.body as { code?: string }).code === '123456'
            ? [200, session]
            : [401, apiError(401, 'Invalid code')],
      },
      { method: 'GET', path: '/auth/me', body: meResponse() },
    ]);
    const { router } = renderApp('/login');
    const user = userEvent.setup();
    await user.type(await screen.findByLabelText('Username or email'), 'alice');
    await user.type(screen.getByLabelText('Password'), 'Sup3rSecret!');
    await user.click(screen.getByRole('button', { name: 'Log in' }));
    await waitFor(() => expect(router.location.pathname).toBe('/login/2fa'));
    expect(router.location.search).toBe('');

    // The route renders in a transition: wait for the new page, not just the new location.
    await user.type(await screen.findByLabelText('Authentication code'), '12');
    await user.click(screen.getByRole('button', { name: 'Verify' }));
    expect(await screen.findByText('Enter the 6-digit code')).toBeInTheDocument();
    await user.clear(screen.getByLabelText('Authentication code'));
    await user.type(screen.getByLabelText('Authentication code'), '654321');
    await user.click(screen.getByRole('button', { name: 'Verify' }));
    expect(await screen.findByText('Invalid code')).toBeInTheDocument();
    await user.clear(screen.getByLabelText('Authentication code'));
    await user.type(screen.getByLabelText('Authentication code'), '123456');
    await user.click(screen.getByRole('button', { name: 'Verify' }));
    await waitFor(() => expect(router.location.pathname).toBe('/challenges'));
  });
});

describe('2FA page', () => {
  it('without an MFA token in state it goes back to login', async () => {
    mockApi();
    const { router } = renderApp('/login/2fa');
    await waitFor(() => expect(router.location.pathname).toBe('/login'));
  });

  it('accepts a recovery code (normalised to upper case)', async () => {
    const m = mockApi([
      { method: 'POST', path: '/auth/2fa/verify', body: session },
      { method: 'GET', path: '/auth/me', body: meResponse() },
    ]);
    const { router } = renderApp('/login');
    await screen.findByLabelText('Username or email');
    router.navigate('/login/2fa', { state: { mfaToken: 'mfa', next: '/terms' } });
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'Use a recovery code instead' }));
    await user.type(screen.getByLabelText('Recovery code'), 'bad');
    await user.click(screen.getByRole('button', { name: 'Verify' }));
    expect(await screen.findByText('Format: XXXXX-XXXXX')).toBeInTheDocument();
    await user.clear(screen.getByLabelText('Recovery code'));
    await user.type(screen.getByLabelText('Recovery code'), 'abcde-12345');
    await user.click(screen.getByRole('button', { name: 'Verify' }));
    await waitFor(() => expect(router.location.pathname).toBe('/terms'));
    expect(m.callsTo('POST', '/auth/2fa/verify')[0]!.body).toEqual({
      mfaToken: 'mfa',
      recoveryCode: 'ABCDE-12345',
    });
    // and back
  });

  it('can switch back to the authenticator code; server errors show on the recovery form', async () => {
    mockApi([
      {
        method: 'POST',
        path: '/auth/2fa/verify',
        status: 401,
        body: apiError(401, 'Invalid recovery code'),
      },
    ]);
    const { router } = renderApp('/login');
    await screen.findByLabelText('Username or email');
    router.navigate('/login/2fa', { state: { mfaToken: 'mfa' } });
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'Use a recovery code instead' }));
    await user.type(screen.getByLabelText('Recovery code'), 'ABCDE-12345');
    await user.click(screen.getByRole('button', { name: 'Verify' }));
    expect(await screen.findByText('Invalid recovery code')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Use the authenticator app' }));
    expect(screen.getByLabelText('Authentication code')).toBeInTheDocument();
  });
});

describe('Register page', () => {
  it('requires accepting the Terms and Privacy Policy and the password rules', async () => {
    const m = mockApi();
    renderApp('/register');
    const user = userEvent.setup();
    await user.type(await screen.findByLabelText('Email'), 'a@b.co');
    await user.type(screen.getByLabelText('Username'), 'alice');
    await user.type(screen.getByLabelText('Password'), 'short');
    await user.click(screen.getByRole('button', { name: 'Create account' }));
    expect(
      await screen.findByText('You must accept the Terms of Service and Privacy Policy'),
    ).toBeInTheDocument();
    expect(screen.getByText(/at least 10 character/)).toBeInTheDocument();
    expect(m.callsTo('POST', '/auth/register')).toHaveLength(0);
    expect(screen.getByRole('link', { name: 'Terms of Service' })).toHaveAttribute(
      'href',
      '/terms',
    );
    expect(screen.getByRole('link', { name: 'Privacy Policy' })).toHaveAttribute(
      'href',
      '/privacy',
    );
  });

  it('maps a server conflict onto the field, then registers, logs in and goes to /team', async () => {
    let attempt = 0;
    mockApi([
      {
        method: 'POST',
        path: '/auth/register',
        reply: () =>
          attempt++ === 0
            ? [
                409,
                apiError(409, 'Username taken', {
                  code: 'CONFLICT',
                  details: [{ path: ['username'], message: 'Username already taken' }],
                }),
              ]
            : [201, { user: session.user }],
      },
      { method: 'POST', path: '/auth/login', body: session },
      { method: 'GET', path: '/auth/me', body: meResponse() },
    ]);
    const { router } = renderApp('/register');
    const user = userEvent.setup();
    await user.type(await screen.findByLabelText('Email'), 'a@b.co');
    await user.type(screen.getByLabelText('Username'), 'alice');
    await user.type(screen.getByLabelText('Password'), 'Sup3rSecret!');
    await user.click(screen.getByRole('checkbox'));
    await user.click(screen.getByRole('button', { name: 'Create account' }));
    expect(await screen.findByText('Username already taken')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Create account' }));
    await waitFor(() => expect(router.location.pathname).toBe('/team'));
    // …and stays there: the guest-only guard must not bounce the new account to /challenges.
    await new Promise((r) => setTimeout(r, 100));
    expect(router.location.pathname).toBe('/team');
  });

  it('signed-in users are sent away from register to their team (or ?next)', async () => {
    mockApi(signedIn());
    const { router } = renderApp('/register');
    await waitFor(() => expect(router.location.pathname).toBe('/team'));
  });

  it('?next still wins on register', async () => {
    mockApi(signedIn());
    const { router } = renderApp('/register?next=/scoreboard');
    await waitFor(() => expect(router.location.pathname).toBe('/scoreboard'));
  });
});
