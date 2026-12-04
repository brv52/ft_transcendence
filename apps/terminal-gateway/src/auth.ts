import { createHmac, timingSafeEqual } from 'node:crypto';
import { TerminalTicketClaims } from '@flaghub/shared';
import { errors as joseErrors, jwtVerify } from 'jose';

/** Must match the API (apps/api/src/attackbox/attackbox.service.ts). */
export const TICKET_ISSUER = 'flaghub';
export const TICKET_AUDIENCE = 'terminal';

export class AuthError extends Error {
  constructor(readonly reason: 'invalid' | 'expired' | 'mismatch' | 'replayed' | 'missing') {
    super(reason);
  }
}

/** Verifies a terminal ticket for `attackboxId` (HS256, issuer, audience, claims, box). */
export async function verifyTicket(
  token: string,
  key: Uint8Array,
  attackboxId: string,
): Promise<TerminalTicketClaims> {
  let payload: unknown;
  try {
    ({ payload } = await jwtVerify(token, key, {
      issuer: TICKET_ISSUER,
      audience: TICKET_AUDIENCE,
      algorithms: ['HS256'],
      requiredClaims: ['exp', 'sub'],
    }));
  } catch (err) {
    throw new AuthError(err instanceof joseErrors.JWTExpired ? 'expired' : 'invalid');
  }
  const claims = TerminalTicketClaims.safeParse(payload);
  if (!claims.success) throw new AuthError('invalid');
  if (claims.data.abx !== attackboxId) throw new AuthError('mismatch');
  return claims.data;
}

export const cookieName = (attackboxId: string) => `fh_term_${attackboxId.replace(/-/g, '')}`;

export interface CookieClaims {
  sub: string;
  tid: string;
  abx: string;
  /** Expiry, epoch seconds. */
  exp: number;
}

/** Cookie value: base64url(JSON) + "." + HMAC-SHA256 (key derived from the ticket secret). */
export class CookieSigner {
  private readonly key: Buffer;

  constructor(secret: string) {
    this.key = createHmac('sha256', secret).update('flaghub:terminal-cookie').digest();
  }

  private mac(body: string): string {
    return createHmac('sha256', this.key).update(body).digest('base64url');
  }

  sign(claims: CookieClaims): string {
    const body = Buffer.from(JSON.stringify(claims)).toString('base64url');
    return `${body}.${this.mac(body)}`;
  }

  verify(value: string | undefined, attackboxId: string, nowSec: number): CookieClaims {
    if (!value) throw new AuthError('missing');
    const [body, mac, extra] = value.split('.');
    if (!body || !mac || extra !== undefined) throw new AuthError('invalid');
    const expected = Buffer.from(this.mac(body));
    const given = Buffer.from(mac);
    if (expected.length !== given.length || !timingSafeEqual(expected, given))
      throw new AuthError('invalid');
    let claims: CookieClaims;
    try {
      claims = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) as CookieClaims;
    } catch {
      throw new AuthError('invalid');
    }
    if (claims.abx !== attackboxId) throw new AuthError('mismatch');
    if (typeof claims.exp !== 'number' || claims.exp <= nowSec) throw new AuthError('expired');
    return claims;
  }
}

/** Minimal Cookie header parser (only what the gateway needs). */
export function readCookie(header: string | undefined, name: string): string | undefined {
  for (const part of (header ?? '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0 && part.slice(0, i).trim() === name) return part.slice(i + 1).trim();
  }
  return undefined;
}
