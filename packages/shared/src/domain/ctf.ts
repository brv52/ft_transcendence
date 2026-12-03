export interface CtfWindow {
  startsAt: Date | string | null;
  endsAt: Date | string | null;
  freezeAt?: Date | string | null;
}

const t = (d: Date | string | null | undefined): number | null =>
  d === null || d === undefined ? null : new Date(d).getTime();

export type CtfPhase = 'NOT_STARTED' | 'RUNNING' | 'ENDED';

/** `startsAt <= now < endsAt`; null bounds are open. */
export function ctfPhase(win: CtfWindow, now: Date = new Date()): CtfPhase {
  const n = now.getTime();
  const s = t(win.startsAt);
  const e = t(win.endsAt);
  if (s !== null && n < s) return 'NOT_STARTED';
  if (e !== null && n >= e) return 'ENDED';
  return 'RUNNING';
}

export function isCtfRunning(win: CtfWindow, now: Date = new Date()): boolean {
  return ctfPhase(win, now) === 'RUNNING';
}

export function isScoreboardFrozen(win: CtfWindow, now: Date = new Date()): boolean {
  const f = t(win.freezeAt);
  return f !== null && now.getTime() > f;
}

/**
 * Instance extension rule (§10.3): allowed only when ≤ `windowSec` remain, and the new expiry
 * is capped at `createdAt + maxTtlSec`. Returns the new expiry or null if not allowed.
 */
export function extendedExpiry(opts: {
  createdAt: Date;
  expiresAt: Date;
  now?: Date;
  ttlSec: number;
  maxTtlSec: number;
  windowSec: number;
}): Date | null {
  const now = (opts.now ?? new Date()).getTime();
  const exp = opts.expiresAt.getTime();
  if (exp <= now) return null;
  if (exp - now > opts.windowSec * 1000) return null;
  const cap = opts.createdAt.getTime() + opts.maxTtlSec * 1000;
  const next = Math.min(exp + opts.ttlSec * 1000, cap);
  return next > exp ? new Date(next) : null;
}
