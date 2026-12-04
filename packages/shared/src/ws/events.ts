import type {
  AchievementTier,
  AttackboxStatus,
  CheckStatus,
  DeployKind,
  InstanceStatus,
  NotificationType,
} from '../constants/enums';
import type { AttackboxIp, DeploySummary, InstanceEndpoint } from '../views/challenges';

/** WebSocket contracts (§11). Namespace `/ws`, path `/socket.io`. */
export const WS_NAMESPACE = '/ws';
export const WS_PATH = '/socket.io';

export const WS_ROOMS = {
  user: (id: string) => `user:${id}`,
  team: (id: string) => `team:${id}`,
  admins: 'role:admin',
  scoreboard: 'scoreboard',
} as const;

export interface ScoreRow {
  rank: number;
  team: { id: string; name: string; slug: string; avatarUrl: string | null };
  score: number;
  solves: number;
  lastSolveAt: string | null;
}

export interface WsUserRef {
  id: string;
  username: string;
  avatarUrl?: string | null;
}

export interface NotificationPayload {
  id: string;
  type: NotificationType;
  payload: Record<string, unknown>;
  readAt: string | null;
  createdAt: string;
}

export interface AnnouncementPayload {
  id: string;
  title: string;
  body: string;
  createdAt: string;
}

export interface InstanceStatusPayload {
  challengeId: string;
  instanceId: string;
  status: InstanceStatus;
  /** v1: first endpoint. */
  host?: string;
  port?: number;
  expiresAt?: string;
  error?: string;
  kind?: DeployKind;
  endpoints?: InstanceEndpoint[];
  hosts?: DeploySummary['hosts'];
}

export interface AttackboxStatusPayload {
  attackboxId: string;
  status: AttackboxStatus;
  ips: AttackboxIp[];
  expiresAt: string;
  sessions: number;
  error?: string;
}

export interface CheckStatusPayload {
  checkId: string;
  challengeId: string;
  status: CheckStatus;
  durationMs?: number;
}

export interface FlagShareAlertPayload {
  id: string;
  challenge: { id: string; title: string };
  ownerTeam: { id: string; name: string };
  submitterTeam: { id: string; name: string };
  submitter: WsUserRef;
  createdAt: string;
}

/**
 * Why a user's sessions were invalidated. The client reacts to `session:revoked` by trying a silent
 * refresh: it succeeds on the device that changed its own password/2FA (that refresh token is kept)
 * and fails everywhere else (refresh tokens revoked) → log out.
 */
export const SESSION_REVOKED_REASONS = [
  'banned',
  'password',
  'security',
  'role',
  'deleted',
] as const;
export type SessionRevokedReason = (typeof SESSION_REVOKED_REASONS)[number];

/** Number of rows pushed in `scoreboard:update` (the full board stays on REST). */
export const WS_SCOREBOARD_TOP = 20;

export interface ServerToClientEvents {
  'scoreboard:update': (p: { top: ScoreRow[]; frozen: boolean }) => void;
  'solve:new': (p: {
    challengeId: string;
    challengeTitle: string;
    teamName: string;
    username: string;
    firstBlood: boolean;
    at: string;
    flagName?: string;
    flagLabel?: string;
    challengeCompleted?: boolean;
  }) => void;
  'instance:status': (p: InstanceStatusPayload) => void;
  'attackbox:status': (p: AttackboxStatusPayload) => void;
  'check:status': (p: CheckStatusPayload) => void;
  'team:member': (p: { event: 'joined' | 'left' | 'kicked' | 'captain'; user: WsUserRef }) => void;
  'team:solve': (p: {
    challengeId: string;
    username: string;
    points: number;
    flagName?: string;
  }) => void;
  'team:presence': (p: { userId: string; online: boolean }) => void;
  'notification:new': (p: NotificationPayload) => void;
  'xp:gained': (p: {
    amount: number;
    reason: string;
    xp: number;
    level: number;
    levelUp: boolean;
  }) => void;
  'achievement:unlocked': (p: {
    code: string;
    name: string;
    icon: string;
    tier: AchievementTier;
    xpReward: number;
  }) => void;
  'announcement:new': (p: AnnouncementPayload) => void;
  'admin:flag-share': (p: FlagShareAlertPayload) => void;
  'admin:instance': (p: InstanceStatusPayload & { teamId: string }) => void;
  'admin:attackbox': (p: AttackboxStatusPayload & { teamId: string }) => void;
  'session:revoked': (p: { reason: SessionRevokedReason }) => void;
}

/** Every client event may take an acknowledgement callback. */
export interface WsAck {
  ok: boolean;
  error?: string;
}

export interface ClientToServerEvents {
  'scoreboard:subscribe': (p: Record<string, never>, ack?: (r: WsAck) => void) => void;
  'scoreboard:unsubscribe': (p: Record<string, never>, ack?: (r: WsAck) => void) => void;
  'presence:ping': (p: Record<string, never>, ack?: (r: WsAck) => void) => void;
}

export interface SocketData {
  userId: string | null;
  role: 'ADMIN' | 'AUTHOR' | 'PLAYER' | 'GUEST';
  teamId: string | null;
}
