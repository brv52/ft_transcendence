import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { apiError, meResponse, mockApi, signedIn } from '@/test/utils';
import { AuthProvider, useAuth } from './auth';
import { session } from './session';

function setup() {
  const client = new QueryClient();
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>
      <AuthProvider>{children}</AuthProvider>
    </QueryClientProvider>
  );
  return { client, ...renderHook(() => useAuth(), { wrapper }) };
}

describe('AuthProvider', () => {
  beforeEach(() => session.set(null));
  afterEach(() => vi.restoreAllMocks());

  it('boots as guest without a refresh cookie', async () => {
    mockApi();
    const { result } = setup();
    expect(result.current.status).toBe('loading');
    await waitFor(() => expect(result.current.status).toBe('guest'));
    expect(result.current.me).toBeNull();
    expect(result.current.hasRole('PLAYER')).toBe(false);
  });

  it('boots authenticated from the refresh cookie and loads /auth/me', async () => {
    const m = mockApi(signedIn({ role: 'AUTHOR' }));
    const { result } = setup();
    await waitFor(() => expect(result.current.status).toBe('authenticated'));
    expect(result.current.me?.user.username).toBe('alice');
    expect(result.current.hasRole('AUTHOR', 'ADMIN')).toBe(true);
    expect(result.current.hasRole('ADMIN')).toBe(false);
    expect(m.callsTo('GET', '/auth/me')[0]!.headers.Authorization).toBe('Bearer token-1');
  });

  it('falls back to guest when /auth/me fails after a refresh', async () => {
    mockApi([
      { method: 'POST', path: '/auth/refresh', body: { accessToken: 't' } },
      { method: 'GET', path: '/auth/me', status: 500, body: apiError(500, 'x') },
    ]);
    const { result } = setup();
    await waitFor(() => expect(result.current.status).toBe('guest'));
    expect(session.accessToken).toBeNull();
  });

  it('login: a session logs in; a 2FA account returns the MFA token instead', async () => {
    const m = mockApi([
      {
        method: 'POST',
        path: '/auth/login',
        reply: (c) =>
          (c.body as { login: string }).login === 'mfa'
            ? [200, { mfaRequired: true, mfaToken: 'mfa-t' }]
            : [200, { accessToken: 'tok', user: meResponse().user }],
      },
      { method: 'GET', path: '/auth/me', body: meResponse() },
      {
        method: 'POST',
        path: '/auth/2fa/verify',
        body: { accessToken: 'tok2', user: meResponse().user },
      },
    ]);
    const { result } = setup();
    await waitFor(() => expect(result.current.status).toBe('guest'));

    let step: unknown;
    await act(async () => {
      step = await result.current.login({ login: 'mfa', password: 'x' });
    });
    expect(step).toEqual({ mfaToken: 'mfa-t' });
    expect(result.current.status).toBe('guest');

    await act(async () => {
      await result.current.verifyMfa({ mfaToken: 'mfa-t', code: '123456' });
    });
    expect(result.current.status).toBe('authenticated');
    expect(session.accessToken).toBe('tok2');
    // Login itself never carries a token.
    expect(m.callsTo('POST', '/auth/login')[0]!.headers.Authorization).toBeUndefined();
  });

  it('register creates the account then logs in with the same credentials', async () => {
    const m = mockApi([
      { method: 'POST', path: '/auth/register', status: 201, body: { user: meResponse().user } },
      {
        method: 'POST',
        path: '/auth/login',
        body: { accessToken: 'tok', user: meResponse().user },
      },
      { method: 'GET', path: '/auth/me', body: meResponse() },
    ]);
    const { result } = setup();
    await waitFor(() => expect(result.current.status).toBe('guest'));
    await act(async () => {
      await result.current.register({
        email: 'a@b.co',
        username: 'alice',
        password: 'Sup3rSecret!',
        acceptTerms: true,
      });
    });
    expect(m.callsTo('POST', '/auth/login')[0]!.body).toEqual({
      login: 'alice',
      password: 'Sup3rSecret!',
    });
    expect(result.current.status).toBe('authenticated');
  });

  it('logout clears the session and the query cache even if the API call fails', async () => {
    mockApi([
      ...signedIn(),
      { method: 'POST', path: '/auth/logout', status: 500, body: apiError(500, 'down') },
    ]);
    const { result, client } = setup();
    await waitFor(() => expect(result.current.status).toBe('authenticated'));
    client.setQueryData(['private'], 1);
    await act(() => result.current.logout());
    expect(result.current.status).toBe('guest');
    expect(client.getQueryData(['private'])).toBeUndefined();
  });

  it('a session that ends elsewhere (failed refresh) turns the user into a guest; reloadMe refetches', async () => {
    const m = mockApi(signedIn());
    const { result } = setup();
    await waitFor(() => expect(result.current.status).toBe('authenticated'));
    await act(() => result.current.reloadMe());
    expect(m.callsTo('GET', '/auth/me')).toHaveLength(2);
    act(() => session.set(null));
    expect(result.current.status).toBe('guest');
  });

  it('invalidating ["me"] (WS: XP gained, team changed) refetches the user', async () => {
    let xp = 150;
    const m = mockApi([
      { method: 'POST', path: '/auth/refresh', body: { accessToken: 't' } },
      { method: 'GET', path: '/auth/me', reply: () => [200, meResponse({ xp })] },
    ]);
    const { result, client } = setup();
    await waitFor(() => expect(result.current.me?.xp).toBe(150));
    expect(m.callsTo('GET', '/auth/me')).toHaveLength(1);
    xp = 300;
    await act(() => client.invalidateQueries({ queryKey: ['me'] }));
    await waitFor(() => expect(result.current.me?.xp).toBe(300));
  });

  it('useAuth outside the provider throws', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    expect(() => renderHook(() => useAuth())).toThrow(/AuthProvider/);
  });
});
