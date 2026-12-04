import type {
  ChallengeState,
  Difficulty,
  FlagType,
  InstanceStatus,
  InstanceType,
  ScoringType,
} from '../constants/enums';

/** GET /challenges as a guest: titles only (§9). */
export interface ChallengeCardGuest {
  id: string;
  slug: string;
  title: string;
  category: string;
  difficulty: Difficulty;
}

/** GET /challenges signed in. */
export interface ChallengeCard extends ChallengeCardGuest {
  value: number;
  solves: number;
  solvedByMyTeam: boolean;
  instanceType: InstanceType;
  hasFiles: boolean;
}

export function isFullCard(c: ChallengeCardGuest | ChallengeCard): c is ChallengeCard {
  return 'value' in c;
}

export interface ChallengeFileView {
  id: string;
  name: string;
  size: number;
  mime: string;
  url: string;
}

export type HintView =
  | { id: string; order: number; cost: number; unlocked: true; content: string }
  | { id: string; order: number; cost: number; unlocked: false };

/** GET /challenges/:id */
export interface ChallengeDetail {
  id: string;
  slug: string;
  title: string;
  description: string;
  category: { slug: string; name: string; color: string };
  difficulty: Difficulty;
  author: string | null;
  value: number;
  solves: number;
  solvedByMyTeam: boolean;
  /** `PREFIX{...}` for dynamic flags, null otherwise. */
  flagFormat: string | null;
  instanceType: InstanceType;
  files: ChallengeFileView[];
  hints: HintView[];
  instance: {
    id: string;
    status: InstanceStatus;
    host: string;
    port: number | null;
    expiresAt: string;
  } | null;
}

/** GET /challenges/:id/solves */
export interface ChallengeSolveRow {
  team: { id: string; name: string; slug: string };
  user: { id: string; username: string } | null;
  firstBlood: boolean;
  createdAt: string;
}

/** POST /hints/:id/unlock */
export interface HintUnlockResult {
  id: string;
  content: string;
  cost: number;
  alreadyUnlocked: boolean;
}

/** POST /challenges/:id/submit */
export interface SubmitResult {
  correct: boolean;
  alreadySolved: boolean;
  points?: number;
  firstBlood?: boolean;
}

/** Instance as returned by /instances and /challenges/:id/instance[...]. */
export interface InstanceView {
  id: string;
  challengeId: string;
  challengeTitle: string;
  status: InstanceStatus;
  host: string | null;
  port: number | null;
  /** `nc host port` or `http://host:port`, only while RUNNING. */
  connection: string | null;
  expiresAt: string;
  createdAt: string;
  error: string | null;
}

export interface AuthorHintView {
  id: string;
  content: string;
  cost: number;
  order: number;
}

export interface AuthorFileView {
  id: string;
  name: string;
  size: number;
  mime: string;
  sha256: string;
  url: string;
}

/** Author/admin view of a challenge: full configuration; a static flag only as `flagSet`. */
export interface AuthorChallengeView {
  id: string;
  slug: string;
  title: string;
  description: string;
  category: { id: string; slug: string; name: string };
  difficulty: Difficulty;
  state: ChallengeState;
  author: { id: string; username: string } | null;
  scoringType: ScoringType;
  initialValue: number;
  minimumValue: number;
  decay: number;
  flagType: FlagType;
  flagSet: boolean;
  flagRegex: string | null;
  flagPrefix: string;
  instanceType: InstanceType;
  imageName: string | null;
  internalPort: number | null;
  instanceTtlSec: number | null;
  readonlyRootfs: boolean;
  hints: AuthorHintView[];
  files: AuthorFileView[];
  publishedAt: string | null;
  createdAt: string;
  updatedAt: string;
}
