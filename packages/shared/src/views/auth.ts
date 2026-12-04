import type { Role, TeamRole } from '../constants/enums';

/** The authenticated user's own view (GET /auth/me `user`, login/2FA responses). */
export interface MeUser {
  id: string;
  email: string;
  username: string;
  role: Role;
  bio: string | null;
  country: string | null;
  avatarUrl: string | null;
  xp: number;
  level: number;
  totpEnabled: boolean;
  createdAt: string;
}

export interface MeTeam {
  id: string;
  name: string;
  slug: string;
  role: TeamRole;
}

/** GET /auth/me */
export interface MeResponse {
  user: MeUser;
  team: MeTeam | null;
  xp: number;
  level: number;
  totpEnabled: boolean;
}

export interface SessionResponse {
  accessToken: string;
  user: MeUser;
}

/** POST /auth/login: a session, or the second step when 2FA is on. */
export type LoginResponse = SessionResponse | { mfaRequired: true; mfaToken: string };

/** POST /auth/refresh */
export interface RefreshResponse {
  accessToken: string;
}

export function isMfaChallenge(r: LoginResponse): r is { mfaRequired: true; mfaToken: string } {
  return 'mfaRequired' in r && r.mfaRequired === true;
}

/** GET /auth/sessions: one row per refresh-token family. */
export interface SessionView {
  id: string;
  userAgent: string | null;
  ip: string | null;
  createdAt: string;
  current: boolean;
}

/** POST /auth/2fa/setup */
export interface TwoFaSetupView {
  otpauthUrl: string;
  qrDataUrl: string;
  secret: string;
}

/** POST /auth/2fa/enable, /auth/2fa/recovery-codes */
export interface RecoveryCodesView {
  recoveryCodes: string[];
}
