import { z } from 'zod';

/**
 * Attackbox and terminal keys shared by the API, the orchestrator and the terminal gateway
 * (§13.7, §13.8).
 */
export const ATTACKBOX_KEYS = {
  /** Hash attackboxId → {s, e, t}: the API-owned state (reconciliation + expiry source). */
  state: 'attackboxes:state',
  /** Target record written by the orchestrator, read by the gateway (never by clients). */
  target: (id: string) => `attackbox:${id}`,
  /** Open terminal WebSockets (gateway INCR/DECR). */
  sessions: (id: string) => `attackbox:${id}:sessions`,
  /** Last terminal activity, epoch ms (gateway), for the idle timeout. */
  active: (id: string) => `attackbox:${id}:active`,
  /** Single-use ticket ids (gateway SET NX). */
  ticket: (sid: string) => `term:ticket:${sid}`,
  /** The orchestrator removed an attackbox on its own (expiry, idle, orphan, gone). */
  expiredChannel: 'attackboxes:expired',
  /** The attackbox was attached to / detached from instance networks. */
  updatedChannel: 'attackbox:updated',
} as const;

export const ATTACKBOX_LABELS = {
  marker: 'flaghub.attackbox',
  id: 'flaghub.attackboxId',
  teamId: 'flaghub.teamId',
  expiresAt: 'flaghub.expiresAt',
  /** On `fh-term-<team>` networks. */
  terminal: 'flaghub.terminal',
  /** Set (compose) on the terminal-gateway container, which the orchestrator joins to them. */
  gateway: 'flaghub.terminal-gateway',
} as const;

/** Unix user ttyd logs in as inside the attackbox. */
export const ATTACKBOX_USER = 'hacker';

export const ATTACKBOX_IMAGE = 'flaghub/attackbox:latest';
export const TTYD_PORT = 7681;
export const terminalNetworkName = (teamId: string) => `fh-term-${teamId}`;
export const attackboxContainerName = (attackboxId: string) => `fh-abx-${attackboxId}`;
export const terminalBasePath = (attackboxId: string) => `/terminal/${attackboxId}`;

export const AttackboxStateEntry = z.object({
  s: z.enum(['STARTING', 'RUNNING']),
  e: z.number().int().nonnegative(),
  t: z.string().uuid(),
});
export type AttackboxStateEntry = z.infer<typeof AttackboxStateEntry>;

export const encodeAttackboxState = (
  status: AttackboxStateEntry['s'],
  expiresAt: Date,
  teamId: string,
): string => JSON.stringify({ s: status, e: expiresAt.getTime(), t: teamId });

export function decodeAttackboxState(raw: string | null | undefined): AttackboxStateEntry | null {
  if (!raw) return null;
  try {
    const parsed = AttackboxStateEntry.safeParse(JSON.parse(raw));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

/** Redis `attackbox:<id>`: where the gateway proxies to, and with which ttyd credential. */
export const AttackboxTarget = z.object({
  teamId: z.string().uuid(),
  ip: z.string().ip(),
  port: z.number().int().min(1).max(65535),
  user: z.string().min(1),
  password: z.string().min(16),
});
export type AttackboxTarget = z.infer<typeof AttackboxTarget>;

export const AttackboxExpiredEvent = z.object({
  attackboxId: z.string().uuid(),
  reason: z.enum(['expired', 'idle', 'orphan', 'gone']),
});
export type AttackboxExpiredEvent = z.infer<typeof AttackboxExpiredEvent>;

export const AttackboxUpdatedEvent = z.object({
  attackboxId: z.string().uuid(),
  ips: z.array(
    z.object({
      network: z.string(),
      ip: z.string(),
      instanceId: z.string().uuid().optional(),
      net: z.string().optional(),
    }),
  ),
});
export type AttackboxUpdatedEvent = z.infer<typeof AttackboxUpdatedEvent>;

/** Terminal ticket claims (JWT HS256, 60 s, single use by `sid`). */
export const TerminalTicketClaims = z.object({
  sub: z.string().uuid(),
  tid: z.string().uuid(),
  abx: z.string().uuid(),
  sid: z.string().min(16).max(64),
});
export type TerminalTicketClaims = z.infer<typeof TerminalTicketClaims>;
export const TERMINAL_TICKET_TTL_SEC = 60;
