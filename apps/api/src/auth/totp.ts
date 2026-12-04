import { randomInt } from 'node:crypto';
import { authenticator } from 'otplib';

/** RFC 6238: SHA1, 6 digits, 30 s step, ±1 step window (§14.4). */
export const totp = authenticator.clone({ step: 30, digits: 6, window: 1 });

export const TOTP_STEP_SEC = 30;

/** 20 random bytes, base32 encoded (32 chars). */
export function generateTotpSecret(): string {
  return totp.generateSecret(20);
}

/**
 * Returns the absolute time-step the code matched (for replay protection), or null.
 * `now` is injectable for tests.
 */
export function matchTotp(code: string, secret: string, now: number = Date.now()): number | null {
  if (!/^\d{6}$/.test(code)) return null;
  const t = totp.clone({ epoch: now });
  const delta = t.checkDelta(code, secret);
  if (delta === null) return null;
  return Math.floor(now / 1000 / TOTP_STEP_SEC) + delta;
}

const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // no 0/O, 1/I ambiguity

/** Recovery codes "XXXXX-XXXXX" (≈50 bits each). */
export function generateRecoveryCodes(count = 10): string[] {
  const one = () => Array.from({ length: 5 }, () => ALPHABET[randomInt(ALPHABET.length)]).join('');
  const codes = new Set<string>();
  while (codes.size < count) codes.add(`${one()}-${one()}`);
  return [...codes];
}
