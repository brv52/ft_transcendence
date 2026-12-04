/** Cross-cutting limits shared by frontend and backend. */
export const PAGINATION = { defaultPage: 1, defaultPageSize: 20, maxPageSize: 100 } as const;

export const AUTH = {
  accessTokenTtlSec: 15 * 60,
  refreshTokenTtlSec: 7 * 24 * 60 * 60,
  mfaTokenTtlSec: 5 * 60,
  mfaMaxAttempts: 5,
  lockoutMaxFailures: 5,
  lockoutWindowSec: 15 * 60,
  refreshCookieName: 'fh_rt',
  refreshCookiePath: '/api/v1/auth',
  csrfHeader: 'X-Requested-With',
  csrfHeaderValue: 'flaghub',
  recoveryCodeCount: 10,
} as const;

export const TEAM = {
  inviteCodeLength: 12,
  inviteTtlSec: 7 * 24 * 60 * 60,
  defaultMaxSize: 5,
} as const;

export const CHALLENGE = {
  descriptionMax: 20_000,
  minInstanceTtlSec: 300,
  maxInstanceTtlSec: 7200,
  extendWindowSec: 10 * 60,
  /** v2 (§16.1) */
  maxFlags: 5,
  maxHosts: 5,
  minLabHosts: 2,
  maxNetworks: 4,
  maxExposedPorts: 3,
  /** solve.py is sent to the checker as base64 in the job payload. */
  maxSolverBytes: 64 * 1024,
} as const;

/** Checker output kept per run (stdout + stderr). */
export const CHECK_OUTPUT_MAX = 64 * 1024;

export const RATE_LIMITS = {
  globalPerMinPerIp: 300,
  authPerMinPerIp: 10,
  submitPerMinPerTeamChallenge: 10,
  instanceStartPerMinPerTeam: 5,
} as const;

export const PRESENCE = { ttlSec: 60, heartbeatSec: 25 } as const;
