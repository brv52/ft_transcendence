import type {
  AttackboxStatus,
  ChallengeState,
  CheckStatus,
  DeployKind,
  Difficulty,
  ExposeProtocol,
  FlagType,
  InstanceStatus,
  InstanceType,
  ScoringType,
  SecurityProfile,
} from '../constants/enums';
import type { DeploySpec, NormalizedDeploy } from '../schemas/deploy';

/** GET /challenges as a guest: titles only (§9). */
export interface ChallengeCardGuest {
  id: string;
  slug: string;
  title: string;
  category: string;
  difficulty: Difficulty;
}

/** One flag of a challenge as players see it (§10.3). */
export interface ChallengeFlagView {
  name: string;
  label: string;
  /** Current value of this flag (retroactive dynamic scoring). */
  value: number;
  solves: number;
  solvedByMyTeam: boolean;
}

/** GET /challenges signed in. */
export interface ChallengeCard extends ChallengeCardGuest {
  /** Σ current flag values. */
  value: number;
  /** Teams that captured every flag. */
  solves: number;
  /** = completedByMyTeam (kept for v1 clients). */
  solvedByMyTeam: boolean;
  /** v1 field, derived from the entry host's first exposed protocol. */
  instanceType: InstanceType;
  hasFiles: boolean;
  deployKind: DeployKind;
  security: SecurityProfile;
  flags: ChallengeFlagView[];
  completedByMyTeam: boolean;
}

/** Deployment summary for players: host names only, never images or internal addresses. */
export interface DeploySummary {
  kind: DeployKind;
  security: SecurityProfile;
  attackbox: boolean;
  hosts: { name: string; entry: boolean; exposed: boolean }[];
}

/** A published port of a running instance. */
export interface InstanceEndpoint {
  hostName: string;
  host: string;
  port: number;
  protocol: ExposeProtocol;
  label: string;
  user?: string;
  /** `http://host:port`, `nc host port` or `ssh user@host -p port`. */
  connection: string;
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
    endpoints: InstanceEndpoint[];
  } | null;
  deployKind: DeployKind;
  security: SecurityProfile;
  flags: ChallengeFlagView[];
  completedByMyTeam: boolean;
  deploy: DeploySummary;
}

/** GET /challenges/:id/solves */
export interface ChallengeSolveRow {
  team: { id: string; name: string; slug: string };
  user: { id: string; username: string } | null;
  firstBlood: boolean;
  createdAt: string;
  flagName: string;
  flagLabel: string;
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
  /** The flag that matched (correct submissions only). */
  flagName?: string;
  flagLabel?: string;
  points?: number;
  firstBlood?: boolean;
  /** The team now holds every flag of the challenge. */
  challengeCompleted?: boolean;
  /** First team to complete the challenge ("full pwn" first blood). */
  completionFirstBlood?: boolean;
}

/** Instance as returned by /instances and /challenges/:id/instance[...]. */
export interface InstanceView {
  id: string;
  challengeId: string;
  challengeTitle: string;
  status: InstanceStatus;
  host: string | null;
  port: number | null;
  /** `nc host port` or `http://host:port`, only while RUNNING (first endpoint). */
  connection: string | null;
  expiresAt: string;
  createdAt: string;
  error: string | null;
  kind: DeployKind;
  /** Every published port, only while RUNNING. */
  endpoints: InstanceEndpoint[];
  hosts: DeploySummary['hosts'];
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
  flags: AuthorFlagView[];
  deployKind: DeployKind;
  security: SecurityProfile;
  attackboxEnabled: boolean;
  ttlSec: number | null;
  deploy: NormalizedDeploy;
  /** True when challenges/<slug>/solve.py exists (the checker can run). */
  hasChecker: boolean;
  hints: AuthorHintView[];
  files: AuthorFileView[];
  /** Only on POST /admin/challenges/:id/state when publishing (never blocks). */
  warnings?: PublishWarning[];
  publishedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export type PublishWarning = 'NO_CHECK' | 'LAST_CHECK_FAILED';

/** Author/admin view of one flag: a STATIC value is write-only (`valueSet`). */
export interface AuthorFlagView {
  id: string;
  name: string;
  label: string;
  order: number;
  type: FlagType;
  valueSet: boolean;
  regex: string | null;
  envVar: string | null;
  scoringType: ScoringType;
  initialValue: number;
  minimumValue: number;
  decay: number;
  solves: number;
}

/** PUT /author/challenges/:id/deploy request body is a DeploySpec. */
export type DeployUpdateBody = DeploySpec;

/** GET /author/challenges/:id/checks */
export interface ChallengeCheckView {
  id: string;
  challengeId: string;
  status: CheckStatus;
  output: string;
  exitCode: number | null;
  durationMs: number | null;
  requestedBy: { id: string; username: string } | null;
  createdAt: string;
  finishedAt: string | null;
}

/** An IP of the attackbox on one network it is attached to. */
export interface AttackboxIp {
  network: string;
  ip: string;
  /** Set for lab/instance networks; absent on the team terminal network. */
  instanceId?: string;
  /** e.g. "Corp Breach · dmz" */
  label: string;
}

/** GET /attackbox */
export interface AttackboxView {
  id: string;
  status: AttackboxStatus;
  ips: AttackboxIp[];
  expiresAt: string;
  createdAt: string;
  sessions: number;
  startedBy: { id: string; username: string } | null;
  error: string | null;
}

/** GET /admin/attackboxes */
export interface AdminAttackboxView extends AttackboxView {
  team: { id: string; name: string; slug: string };
  containerId: string | null;
  stoppedAt: string | null;
}

/** POST /attackbox/ticket */
export interface TerminalTicketView {
  url: string;
  expiresAt: string;
}

/** GET /meta (public) */
export interface PlatformMeta {
  /** Instance OCI runtime; always `runc` (gVisor is not used). Null until the orchestrator boots. */
  sandbox: { runtime: 'runsc' | 'runc'; degraded: boolean } | null;
  attackbox: { enabled: boolean };
}
