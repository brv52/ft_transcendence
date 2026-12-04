/**
 * Domain enums mirrored from the Prisma schema. Kept as `as const` tuples so they can feed
 * both `z.enum(...)` and TypeScript union types without depending on @prisma/client.
 */
export const ROLES = ['ADMIN', 'AUTHOR', 'PLAYER'] as const;
export type Role = (typeof ROLES)[number];

export const TEAM_ROLES = ['CAPTAIN', 'MEMBER'] as const;
export type TeamRole = (typeof TEAM_ROLES)[number];

export const INVITE_STATUSES = ['PENDING', 'ACCEPTED', 'DECLINED', 'REVOKED', 'EXPIRED'] as const;
export type InviteStatus = (typeof INVITE_STATUSES)[number];

export const DIFFICULTIES = ['EASY', 'MEDIUM', 'HARD', 'INSANE'] as const;
export type Difficulty = (typeof DIFFICULTIES)[number];

export const CHALLENGE_STATES = ['DRAFT', 'REVIEW', 'PUBLISHED', 'ARCHIVED'] as const;
export type ChallengeState = (typeof CHALLENGE_STATES)[number];

export const SCORING_TYPES = ['STATIC', 'DYNAMIC'] as const;
export type ScoringType = (typeof SCORING_TYPES)[number];

export const FLAG_TYPES = ['STATIC', 'REGEX', 'DYNAMIC'] as const;
export type FlagType = (typeof FLAG_TYPES)[number];

export const INSTANCE_TYPES = ['NONE', 'HTTP', 'TCP'] as const;
export type InstanceType = (typeof INSTANCE_TYPES)[number];

/** v2 deployments (§13.1): NONE = static challenge, SINGLE = one host, LAB = several hosts. */
export const DEPLOY_KINDS = ['NONE', 'SINGLE', 'LAB'] as const;
export type DeployKind = (typeof DEPLOY_KINDS)[number];

export const SECURITY_PROFILES = ['STRICT', 'MACHINE'] as const;
export type SecurityProfile = (typeof SECURITY_PROFILES)[number];

/** How a published port is shown to players: a link, `nc …` or `ssh user@… -p …`. */
export const EXPOSE_PROTOCOLS = ['http', 'tcp', 'ssh'] as const;
export type ExposeProtocol = (typeof EXPOSE_PROTOCOLS)[number];

export const ATTACKBOX_STATUSES = ['STARTING', 'RUNNING', 'STOPPING', 'STOPPED', 'FAILED'] as const;
export type AttackboxStatus = (typeof ATTACKBOX_STATUSES)[number];

export const CHECK_STATUSES = ['RUNNING', 'PASSED', 'FAILED', 'ERROR'] as const;
export type CheckStatus = (typeof CHECK_STATUSES)[number];

export const INSTANCE_STATUSES = ['STARTING', 'RUNNING', 'STOPPING', 'STOPPED', 'FAILED'] as const;
export type InstanceStatus = (typeof INSTANCE_STATUSES)[number];
export const ACTIVE_INSTANCE_STATUSES = [
  'STARTING',
  'RUNNING',
] as const satisfies readonly InstanceStatus[];

export const FILE_KINDS = ['USER_AVATAR', 'TEAM_AVATAR', 'CHALLENGE_ATTACHMENT'] as const;
export type FileKind = (typeof FILE_KINDS)[number];

export const NOTIFICATION_TYPES = [
  'SOLVE',
  'FIRST_BLOOD',
  'TEAM_INVITE',
  'TEAM_JOIN',
  'TEAM_KICK',
  'ACHIEVEMENT',
  'ANNOUNCEMENT',
  'INSTANCE',
  'CHALLENGE_REVIEW',
  'SYSTEM',
] as const;
export type NotificationType = (typeof NOTIFICATION_TYPES)[number];

export const ACHIEVEMENT_TIERS = ['bronze', 'silver', 'gold'] as const;
export type AchievementTier = (typeof ACHIEVEMENT_TIERS)[number];
