import { screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { beforeEach, describe, expect, it } from 'vitest';
import { AuthProvider } from '@/lib/auth';
import { session } from '@/lib/session';
import { mockApi, renderRoutes, signedIn } from '@/test/utils';
import { safeNext } from '@/lib/redirect';
import { GuestOnly, RequireAuth } from './guards';

function renderAt(path: string) {
  const routes = [
    { path: '/login', element: <p>login page</p> },
    {
      path: '/private',
      element: (
        <RequireAuth>
          <p>secret</p>
        </RequireAuth>
      ),
    },
    {
      path: '/admin',
      element: (
        <RequireAuth roles={['ADMIN']}>
          <p>admin area</p>
        </RequireAuth>
      ),
    },
    {
      path: '/guest',
      element: (
        <GuestOnly>
          <p>guest form</p>
        </GuestOnly>
      ),
    },
    { path: '/challenges', element: <p>challenges</p> },
    { path: '/team', element: <p>team</p> },
  ];
  return renderRoutes(routes, path, (ui) => (
    <QueryClientProvider client={new QueryClient()}>
      <AuthProvider>{ui}</AuthProvider>
    </QueryClientProvider>
  )).router;
}

describe('route guards', () => {
  beforeEach(() => session.set(null));

  it('RequireAuth shows a spinner while loading, then redirects guests to login with ?next', async () => {
    mockApi();
    const router = renderAt('/private?tab=1');
    expect(screen.getByRole('status')).toBeInTheDocument();
    await waitFor(() => expect(router.location.pathname).toBe('/login'));
    expect(router.location.search).toBe(`?next=${encodeURIComponent('/private?tab=1')}`);
  });

  it('RequireAuth lets signed-in users through and hides role areas behind a 404', async () => {
    mockApi(signedIn({ role: 'PLAYER' }));
    renderAt('/private');
    expect(await screen.findByText('secret')).toBeInTheDocument();
  });

  it('wrong role renders the 404 page', async () => {
    mockApi(signedIn({ role: 'PLAYER' }));
    renderAt('/admin');
    expect(await screen.findByText('Page not found')).toBeInTheDocument();
    expect(screen.queryByText('admin area')).toBeNull();
  });

  it('admins reach role areas', async () => {
    mockApi(signedIn({ role: 'ADMIN' }));
    renderAt('/admin');
    expect(await screen.findByText('admin area')).toBeInTheDocument();
  });

  it('GuestOnly shows the form to guests and sends signed-in users to ?next', async () => {
    mockApi();
    renderAt('/guest');
    expect(await screen.findByText('guest form')).toBeInTheDocument();
  });

  it('GuestOnly redirects authenticated users to a safe next', async () => {
    mockApi(signedIn());
    const router = renderAt('/guest?next=%2Fteam');
    await waitFor(() => expect(router.location.pathname).toBe('/team'));
  });

  it('safeNext refuses external and protocol-relative targets', () => {
    expect(safeNext('/team')).toBe('/team');
    expect(safeNext(null)).toBe('/challenges');
    expect(safeNext('https://evil.example')).toBe('/challenges');
    expect(safeNext('//evil.example')).toBe('/challenges');
    expect(safeNext('/\\evil.example')).toBe('/challenges');
  });
});
