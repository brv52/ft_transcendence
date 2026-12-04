import { Bell } from 'lucide-react';
import { Link } from 'react-router-dom';
import { Button } from '@/components/ui/button';
import { useUnreadCount } from '@/lib/queries';

/** Navbar bell with the unread count (refreshed by `notification:new`). */
export function NotificationBell() {
  const unread = useUnreadCount(true).data ?? 0;
  const label = unread ? `Notifications, ${unread} unread` : 'Notifications';
  return (
    <Button variant="ghost" size="icon" asChild>
      <Link to="/notifications" aria-label={label} className="relative">
        <Bell className="h-4 w-4" aria-hidden />
        {unread > 0 && (
          <span
            className="absolute -right-0.5 -top-0.5 min-w-[1.1rem] rounded-full bg-danger px-1 text-center text-[10px] font-bold leading-[1.1rem] text-danger-fg"
            aria-hidden
          >
            {unread > 99 ? '99+' : unread}
          </span>
        )}
      </Link>
    </Button>
  );
}
