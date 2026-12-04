import type { Role } from '@flaghub/shared';
import type { ReactNode } from 'react';
import { Navigate, useLocation } from 'react-router-dom';
import { PageSpinner } from '@/components/ui/spinner';
import { useAuth } from '@/lib/auth';
import { safeNext } from '@/lib/redirect';
import { NotFoundPage } from '@/pages/NotFoundPage';

/**
 * Signed-in users only; optionally restricted to roles. Wrong role renders 404 so admin/author
 * areas are not advertised (the API enforces access regardless).
 */
export function RequireAuth({ roles, children }: { roles?: Role[]; children: ReactNode }) {
  const { status, hasRole } = useAuth();
  const location = useLocation();
  if (status === 'loading') return <PageSpinner />;
  if (status === 'guest') {
    const next = encodeURIComponent(location.pathname + location.search);
    return <Navigate to={`/login?next=${next}`} replace />;
  }
  if (roles && !hasRole(...roles)) return <NotFoundPage />;
  return <>{children}</>;
}

/**
 * Login/register pages: signed-in users are sent on (`?next`, else `home`). The redirect is also
 * what a fresh login/registration lands on, because the auth state can render before the page's
 * own navigate() runs.
 */
export function GuestOnly({ children, home }: { children: ReactNode; home?: string }) {
  const { status } = useAuth();
  const location = useLocation();
  if (status === 'loading') return <PageSpinner />;
  if (status === 'authenticated')
    return (
      <Navigate
        to={safeNext(new URLSearchParams(location.search).get('next') ?? home ?? null)}
        replace
      />
    );
  return <>{children}</>;
}
