import { Inject, Injectable } from '@nestjs/common';
import type { Role } from '@flaghub/shared';
import { AUTH } from '@flaghub/shared';
import { errors as joseErrors, jwtVerify, SignJWT } from 'jose';
import { randomUUID } from 'node:crypto';
import { APP_SECRETS, type AppSecrets } from '../secrets/secrets.types';

export interface AccessClaims {
  sub: string;
  role: Role;
  tid: string | null;
  sv: number;
  /** Expiry (epoch seconds); set on verified tokens only. */
  exp?: number;
}

export interface MfaClaims {
  sub: string;
  jti: string;
}

const ISSUER = 'flaghub';
const enc = (s: string) => new TextEncoder().encode(s);

export class TokenError extends Error {
  constructor(public readonly reason: 'expired' | 'invalid') {
    super(`token ${reason}`);
  }
}

/** HS256 JWTs: access tokens (15 min) and short-lived MFA step tokens (5 min, separate key). */
@Injectable()
export class TokenService {
  private readonly accessKey: Uint8Array;
  private readonly mfaKey: Uint8Array;

  constructor(@Inject(APP_SECRETS) secrets: AppSecrets) {
    this.accessKey = enc(secrets.jwtAccessSecret);
    this.mfaKey = enc(secrets.jwtMfaSecret);
  }

  signAccess(c: AccessClaims, ttlSec: number = AUTH.accessTokenTtlSec): Promise<string> {
    return new SignJWT({ role: c.role, tid: c.tid, sv: c.sv, typ: 'access' })
      .setProtectedHeader({ alg: 'HS256', typ: 'JWT' })
      .setSubject(c.sub)
      .setIssuer(ISSUER)
      .setIssuedAt()
      .setExpirationTime(`${ttlSec}s`)
      .sign(this.accessKey);
  }

  async verifyAccess(token: string): Promise<AccessClaims> {
    const { payload } = await this.verify(token, this.accessKey, 'access');
    if (
      typeof payload.sub !== 'string' ||
      typeof payload.role !== 'string' ||
      typeof payload.sv !== 'number'
    ) {
      throw new TokenError('invalid');
    }
    return {
      sub: payload.sub,
      role: payload.role as Role,
      tid: typeof payload.tid === 'string' ? payload.tid : null,
      sv: payload.sv,
      ...(typeof payload.exp === 'number' ? { exp: payload.exp } : {}),
    };
  }

  signMfa(
    sub: string,
    ttlSec: number = AUTH.mfaTokenTtlSec,
  ): Promise<{ token: string; jti: string }> {
    const jti = randomUUID();
    return new SignJWT({ typ: 'mfa' })
      .setProtectedHeader({ alg: 'HS256', typ: 'JWT' })
      .setSubject(sub)
      .setJti(jti)
      .setIssuer(ISSUER)
      .setIssuedAt()
      .setExpirationTime(`${ttlSec}s`)
      .sign(this.mfaKey)
      .then((token) => ({ token, jti }));
  }

  async verifyMfa(token: string): Promise<MfaClaims> {
    const { payload } = await this.verify(token, this.mfaKey, 'mfa');
    if (typeof payload.sub !== 'string' || typeof payload.jti !== 'string')
      throw new TokenError('invalid');
    return { sub: payload.sub, jti: payload.jti };
  }

  private async verify(token: string, key: Uint8Array, typ: string) {
    try {
      const res = await jwtVerify(token, key, { issuer: ISSUER, algorithms: ['HS256'] });
      if (res.payload.typ !== typ) throw new TokenError('invalid');
      return res;
    } catch (err) {
      if (err instanceof TokenError) throw err;
      throw new TokenError(err instanceof joseErrors.JWTExpired ? 'expired' : 'invalid');
    }
  }
}
