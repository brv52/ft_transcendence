import type { Role, TeamRole } from '../constants/enums';
import type { FlagShareAlertPayload } from '../ws/events';
import type { InstanceView } from './challenges';
import type { TeamSummary } from './teams';

/** GET /admin/stats (§10): dashboard counters. */
export interface AdminStats {
  users: { total: number; banned: number; online: number };
  teams: number;
  challenges: { published: number; inReview: number };
  solves: number;
  submissions: { lastHour: number; correctLastHour: number };
  activeInstances: number;
  openFlagShareAlerts: number;
  activeAttackboxes: number;
  /** Instance OCI runtime, written by the orchestrator at boot; null until it has started once.
   * Always `runc`: gVisor is not used (it breaks setuid privesc and the labs' embedded DNS). */
  sandbox: { runtime: 'runsc' | 'runc'; degraded: boolean } | null;
}

/** GET /admin/users rows: never hashes or secrets. */
export interface AdminUserView {
  id: string;
  email: string;
  username: string;
  role: Role;
  xp: number;
  level: number;
  totpEnabled: boolean;
  banned: { at: string; reason: string | null } | null;
  team: (TeamSummary & { role: TeamRole }) | null;
  lastSeenAt: string | null;
  createdAt: string;
}

/** GET /admin/audit-logs rows. */
export interface AuditLogView {
  id: string;
  action: string;
  actor: { id: string; username: string } | null;
  targetType: string | null;
  targetId: string | null;
  meta: unknown;
  ip: string | null;
  createdAt: string;
}

/** GET /admin/flag-share-alerts rows. */
export type FlagShareAlertView = FlagShareAlertPayload & { resolvedAt: string | null };

/** GET /admin/instances rows. */
export interface AdminInstanceView extends InstanceView {
  team: { id: string; name: string; slug: string };
  startedBy: { id: string; username: string };
  /** First container (v1 field). */
  containerId: string | null;
  containers: { hostName: string; containerId: string }[];
  stoppedAt: string | null;
}

/** GET /admin/config (dates as ISO strings on the wire). */
export interface AdminCtfConfig {
  name: string;
  startsAt: string | null;
  endsAt: string | null;
  freezeAt: string | null;
  registrationOpen: boolean;
  maxTeamSize: number;
}

/** POST /admin/challenges/import */
export interface ImportReport {
  created: string[];
  updated: string[];
  skipped: string[];
  errors: { slug: string; message: string }[];
}
