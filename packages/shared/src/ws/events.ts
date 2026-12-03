import type { AchievementTier, InstanceStatus, NotificationType } from '../constants/enums';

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
  host?: string;
  port?: number;
  expiresAt?: string;
  error?: string;
}

export interface FlagShareAlertPayload {
  id: string;
  challenge: { id: string; title: string };
  ownerTeam: { id: string; name: string };
  submitterTeam: { id: string; name: string };
  submitter: WsUserRef;
  createdAt: string;
}

export interface ServerToClientEvents {
  'scoreboard:update': (p: { top: ScoreRow[]; frozen: boolean }) => void;
  'solve:new': (p: {
    challengeId: string;
    challengeTitle: string;
    teamName: string;
    username: string;
    firstBlood: boolean;
    at: string;
  }) => void;
  'instance:status': (p: InstanceStatusPayload) => void;
  'team:member': (p: { event: 'joined' | 'left' | 'kicked' | 'captain'; user: WsUserRef }) => void;
  'team:solve': (p: { challengeId: string; username: string; points: number }) => void;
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
  'session:revoked': (p: Record<string, never>) => void;
}

export interface ClientToServerEvents {
  'scoreboard:subscribe': (p: Record<string, never>) => void;
  'scoreboard:unsubscribe': (p: Record<string, never>) => void;
  'presence:ping': (p: Record<string, never>) => void;
}

export interface SocketData {
  userId: string | null;
  role: 'ADMIN' | 'AUTHOR' | 'PLAYER' | 'GUEST';
  teamId: string | null;
}
