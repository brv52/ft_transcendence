import { Suspense } from 'react';
import { NavLink, Outlet } from 'react-router-dom';
import { PageSpinner } from '@/components/ui/spinner';
import { cn } from '@/lib/utils';

const LINKS = [
  { to: '/admin', label: 'Dashboard', end: true },
  { to: '/admin/users', label: 'Users' },
  { to: '/admin/teams', label: 'Teams' },
  { to: '/admin/challenges', label: 'Challenges' },
  { to: '/admin/instances', label: 'Instances' },
  { to: '/admin/attackboxes', label: 'Attackboxes' },
  { to: '/admin/alerts', label: 'Alerts' },
  { to: '/admin/announcements', label: 'Announcements' },
  { to: '/admin/config', label: 'Config' },
  { to: '/admin/audit', label: 'Audit log' },
] as const;

/** `/admin/*` shell. The UI hides it from non-admins; the API enforces it regardless. */
export function AdminLayout() {
  return (
    <div className="grid gap-6 md:grid-cols-[11rem_1fr]">
      <nav aria-label="Admin" className="flex gap-1 overflow-x-auto md:flex-col">
        {LINKS.map((l) => (
          <NavLink
            key={l.to}
            to={l.to}
            end={'end' in l}
            className={({ isActive }) =>
              cn(
                'whitespace-nowrap rounded-md px-3 py-2 text-sm',
                isActive
                  ? 'bg-primary/15 text-primary'
                  : 'text-muted-fg hover:bg-muted hover:text-fg',
              )
            }
          >
            {l.label}
          </NavLink>
        ))}
      </nav>
      <div className="min-w-0">
        <Suspense fallback={<PageSpinner />}>
          <Outlet />
        </Suspense>
      </div>
    </div>
  );
}
