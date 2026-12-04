import { levelProgress } from '@flaghub/shared';
import { Flag, LogOut, Menu, PenSquare, Settings, Shield, User } from 'lucide-react';
import { Link, NavLink, useNavigate } from 'react-router-dom';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Sheet, SheetClose, SheetContent, SheetTitle, SheetTrigger } from '@/components/ui/sheet';
import { useAuth } from '@/lib/auth';
import { cn } from '@/lib/utils';
import { ThemeToggle } from './ThemeToggle';
import { NotificationBell } from '@/components/notifications/NotificationBell';

const NAV_LINKS = [
  { to: '/challenges', label: 'Challenges' },
  { to: '/scoreboard', label: 'Scoreboard' },
  { to: '/leaderboard', label: 'Leaderboard' },
  { to: '/teams', label: 'Teams' },
] as const;

const linkClass = ({ isActive }: { isActive: boolean }) =>
  cn(
    'rounded-md px-3 py-2 text-sm transition-colors hover:text-primary',
    isActive ? 'text-primary' : 'text-muted-fg',
  );

export function Navbar() {
  const { status, me, hasRole, logout } = useAuth();
  const navigate = useNavigate();
  const progress = me ? levelProgress(me.xp) : null;

  const onLogout = async () => {
    await logout();
    navigate('/');
  };

  return (
    <header className="sticky top-0 z-40 border-b border-border bg-bg/90 backdrop-blur">
      <nav className="container flex h-14 items-center gap-2" aria-label="Main">
        <Sheet>
          <SheetTrigger asChild>
            <Button variant="ghost" size="icon" className="md:hidden" aria-label="Open menu">
              <Menu className="h-5 w-5" aria-hidden />
            </Button>
          </SheetTrigger>
          <SheetContent>
            <SheetTitle className="font-mono text-primary">FlagHub</SheetTitle>
            <div className="flex flex-col">
              {NAV_LINKS.map((l) => (
                <SheetClose asChild key={l.to}>
                  <NavLink to={l.to} className={linkClass}>
                    {l.label}
                  </NavLink>
                </SheetClose>
              ))}
            </div>
          </SheetContent>
        </Sheet>

        <Link to="/" className="flex items-center gap-2 font-mono font-bold text-primary">
          <Flag className="h-5 w-5" aria-hidden />
          <span>FlagHub</span>
        </Link>
        <div className="ml-4 hidden items-center md:flex">
          {NAV_LINKS.map((l) => (
            <NavLink key={l.to} to={l.to} className={linkClass}>
              {l.label}
            </NavLink>
          ))}
        </div>

        <div className="ml-auto flex items-center gap-1">
          <ThemeToggle />
          {me && <NotificationBell />}
          {status === 'guest' && (
            <>
              <Button asChild variant="ghost" size="sm">
                <Link to="/login">Log in</Link>
              </Button>
              <Button asChild size="sm">
                <Link to="/register">Register</Link>
              </Button>
            </>
          )}
          {me && progress && (
            <>
              <div
                className="mr-2 hidden w-28 sm:block"
                title={`${progress.xpForNext - progress.xp} XP to level ${progress.level + 1}`}
              >
                <div className="flex justify-between font-mono text-xs text-muted-fg">
                  <span>Lv {progress.level}</span>
                  <span>{me.xp} XP</span>
                </div>
                <div
                  className="mt-1 h-1.5 overflow-hidden rounded-full bg-muted"
                  role="progressbar"
                  aria-label="Level progress"
                  aria-valuemin={0}
                  aria-valuemax={100}
                  aria-valuenow={Math.round(progress.progress * 100)}
                >
                  <div
                    className="h-full bg-primary"
                    style={{ width: `${Math.round(progress.progress * 100)}%` }}
                  />
                </div>
              </div>
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button variant="ghost" size="icon" aria-label="Account menu">
                    {me.user.avatarUrl ? (
                      <img
                        src={me.user.avatarUrl}
                        alt=""
                        className="h-8 w-8 rounded-full object-cover"
                      />
                    ) : (
                      <span className="flex h-8 w-8 items-center justify-center rounded-full bg-muted font-mono text-sm uppercase">
                        {me.user.username.slice(0, 1)}
                      </span>
                    )}
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end">
                  <DropdownMenuLabel>{me.user.username}</DropdownMenuLabel>
                  <DropdownMenuItem onSelect={() => navigate(`/users/${me.user.username}`)}>
                    <User className="h-4 w-4" aria-hidden /> Profile
                  </DropdownMenuItem>
                  <DropdownMenuItem onSelect={() => navigate('/settings/profile')}>
                    <Settings className="h-4 w-4" aria-hidden /> Settings
                  </DropdownMenuItem>
                  {hasRole('AUTHOR', 'ADMIN') && (
                    <DropdownMenuItem onSelect={() => navigate('/author')}>
                      <PenSquare className="h-4 w-4" aria-hidden /> Author
                    </DropdownMenuItem>
                  )}
                  {hasRole('ADMIN') && (
                    <DropdownMenuItem onSelect={() => navigate('/admin')}>
                      <Shield className="h-4 w-4" aria-hidden /> Admin
                    </DropdownMenuItem>
                  )}
                  <DropdownMenuSeparator />
                  <DropdownMenuItem onSelect={() => void onLogout()}>
                    <LogOut className="h-4 w-4" aria-hidden /> Log out
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            </>
          )}
        </div>
      </nav>
    </header>
  );
}
