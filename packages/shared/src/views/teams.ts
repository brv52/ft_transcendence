import type { InviteStatus, TeamRole } from '../constants/enums';
import type { LevelProgress } from '../domain/levels';
import type { UnlockedAchievement } from './gamification';

export interface TeamSummary {
  id: string;
  name: string;
  slug: string;
}

/** GET /teams rows. */
export interface TeamListItem extends TeamSummary {
  description: string | null;
  avatarUrl: string | null;
  memberCount: number;
  solveCount: number;
  score: number;
  rank: number | null;
}

export interface TeamMemberView {
  id: string;
  username: string;
  avatarUrl: string | null;
  role: TeamRole;
  joinedAt: string;
}

export interface SolveRef {
  challenge: { id: string; slug: string; title: string; category: string };
  firstBlood: boolean;
  createdAt: string;
}

/** GET /teams/:slug */
export interface TeamDetail extends TeamSummary {
  description: string | null;
  avatarUrl: string | null;
  createdAt: string;
  score: number;
  rank: number | null;
  members: TeamMemberView[];
  solves: (SolveRef & { user: { id: string; username: string } })[];
}

/** POST /teams */
export interface TeamCreated extends TeamSummary {
  description: string | null;
  inviteCode: string;
}

interface InviteBase {
  id: string;
  status: InviteStatus;
  expiresAt: string;
  createdAt: string;
}

/** GET /teams/:id/invites (captain view). */
export interface TeamInviteView extends InviteBase {
  user: { id: string; username: string; avatarUrl: string | null };
}

/** GET /users/me/invites */
export interface MyInviteView extends InviteBase {
  team: TeamSummary;
  invitedBy: { id: string; username: string };
}

/** GET /users/:username */
export interface UserProfile extends LevelProgress {
  id: string;
  username: string;
  bio: string | null;
  country: string | null;
  role: 'ADMIN' | 'AUTHOR' | 'PLAYER';
  avatarUrl: string | null;
  createdAt: string;
  team: (TeamSummary & { role: TeamRole }) | null;
  solves: SolveRef[];
  achievements: UnlockedAchievement[];
}
