import type { CtfStatus } from '@flaghub/shared';

/** What the countdown counts towards in each phase. */
export function countdownTarget(ctf: CtfStatus): { label: string; at: number } | null {
  if (ctf.phase === 'NOT_STARTED' && ctf.startsAt)
    return { label: 'Starts in', at: Date.parse(ctf.startsAt) };
  if (ctf.phase === 'RUNNING' && ctf.endsAt)
    return { label: 'Ends in', at: Date.parse(ctf.endsAt) };
  return null;
}
