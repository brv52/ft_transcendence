import {
  AlertTriangle,
  Boxes,
  ClipboardCheck,
  Flag,
  Send,
  ShieldAlert,
  TerminalSquare,
  Users,
  UsersRound,
} from 'lucide-react';
import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { Card, CardContent } from '@/components/ui/card';
import { PageSpinner } from '@/components/ui/spinner';
import { useAdminStats } from '@/lib/admin-queries';
import { errorMessage } from '@/lib/api';
import { cn } from '@/lib/utils';

function Tile({
  icon,
  label,
  value,
  detail,
  to,
  alert,
}: {
  icon: ReactNode;
  label: string;
  value: number;
  detail?: string;
  to?: string;
  alert?: boolean;
}) {
  const body = (
    <Card className={cn('h-full', to && 'hover:border-primary/60', alert && 'border-warning/60')}>
      <CardContent className="flex flex-col gap-1 p-5">
        <span className="flex items-center gap-2 text-sm text-muted-fg">
          {icon} {label}
        </span>
        <span className={cn('font-mono text-3xl font-bold', alert && 'text-warning')}>{value}</span>
        {detail && <span className="text-xs text-muted-fg">{detail}</span>}
      </CardContent>
    </Card>
  );
  return to ? (
    <Link
      to={to}
      className="rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
    >
      {body}
    </Link>
  ) : (
    body
  );
}

/** `/admin`: live counters (refreshed every 15 s and on admin WS events). */
export function AdminDashboardPage() {
  const q = useAdminStats();
  if (q.isPending) return <PageSpinner />;
  if (q.isError)
    return (
      <p role="alert" className="text-danger">
        {errorMessage(q.error)}
      </p>
    );
  const s = q.data;
  const icon = 'h-4 w-4';
  return (
    <div className="space-y-6">
      <h1 className="text-2xl font-bold">Dashboard</h1>
      {s.sandbox?.degraded && (
        <p
          role="status"
          className="flex items-start gap-2 rounded-md border border-warning/50 bg-warning/10 p-3 text-sm text-warning"
        >
          <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
          <span>
            <strong>Machine sandbox degraded:</strong> gVisor (runsc) is not available, so machine
            challenges and attackboxes run on runc. Install gVisor on the Docker host for stronger
            isolation.
          </span>
        </p>
      )}
      <section aria-label="Statistics" className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <Tile
          icon={<Users className={icon} aria-hidden />}
          label="Users"
          value={s.users.total}
          detail={`${s.users.online} online · ${s.users.banned} banned`}
          to="/admin/users"
        />
        <Tile
          icon={<UsersRound className={icon} aria-hidden />}
          label="Teams"
          value={s.teams}
          to="/admin/teams"
        />
        <Tile
          icon={<Flag className={icon} aria-hidden />}
          label="Published challenges"
          value={s.challenges.published}
          detail={`${s.solves} solves`}
        />
        <Tile
          icon={<ClipboardCheck className={icon} aria-hidden />}
          label="Awaiting review"
          value={s.challenges.inReview}
          to="/admin/challenges"
          alert={s.challenges.inReview > 0}
        />
        <Tile
          icon={<Send className={icon} aria-hidden />}
          label="Submissions (last hour)"
          value={s.submissions.lastHour}
          detail={`${s.submissions.correctLastHour} correct`}
        />
        <Tile
          icon={<Boxes className={icon} aria-hidden />}
          label="Active instances"
          value={s.activeInstances}
          to="/admin/instances"
        />
        <Tile
          icon={<TerminalSquare className={icon} aria-hidden />}
          label="Active attackboxes"
          value={s.activeAttackboxes}
          detail={s.sandbox ? `sandbox: ${s.sandbox.runtime}` : undefined}
          to="/admin/attackboxes"
        />
        <Tile
          icon={<AlertTriangle className={icon} aria-hidden />}
          label="Open flag-sharing alerts"
          value={s.openFlagShareAlerts}
          to="/admin/alerts"
          alert={s.openFlagShareAlerts > 0}
        />
      </section>
    </div>
  );
}
