import { SignJWT } from 'jose';
import type { AppSecrets } from '../secrets/secrets.types';
import { TokenError, TokenService } from './token.service';

const secrets = { jwtAccessSecret: 'a'.repeat(48), jwtMfaSecret: 'm'.repeat(48) } as AppSecrets;

describe('TokenService', () => {
  const svc = new TokenService(secrets);

  it('round-trips access claims', async () => {
    const before = Math.floor(Date.now() / 1000);
    const t = await svc.signAccess({ sub: 'u1', role: 'PLAYER', tid: 't1', sv: 3 }, 900);
    const claims = await svc.verifyAccess(t);
    expect(claims).toEqual({
      sub: 'u1',
      role: 'PLAYER',
      tid: 't1',
      sv: 3,
      exp: expect.any(Number),
    });
    // exp drives the WebSocket expiry disconnect.
    expect(claims.exp! - before).toBeGreaterThanOrEqual(899);
    expect(claims.exp! - before).toBeLessThanOrEqual(901);
    const noTeam = await svc.signAccess({ sub: 'u1', role: 'ADMIN', tid: null, sv: 0 });
    await expect(svc.verifyAccess(noTeam)).resolves.toMatchObject({ tid: null });
  });

  it('rejects expired tokens with reason "expired"', async () => {
    const t = await svc.signAccess({ sub: 'u', role: 'PLAYER', tid: null, sv: 0 }, -10);
    await expect(svc.verifyAccess(t)).rejects.toMatchObject({ reason: 'expired' });
  });

  it('rejects tampered, foreign-key and garbage tokens', async () => {
    const t = await svc.signAccess({ sub: 'u', role: 'PLAYER', tid: null, sv: 0 });
    const [h, p, s] = t.split('.');
    const forged = Buffer.from(
      JSON.stringify({ ...JSON.parse(Buffer.from(p!, 'base64url').toString()), role: 'ADMIN' }),
    ).toString('base64url');
    await expect(svc.verifyAccess(`${h}.${forged}.${s}`)).rejects.toMatchObject({
      reason: 'invalid',
    });
    const other = new TokenService({ ...secrets, jwtAccessSecret: 'x'.repeat(48) });
    await expect(other.verifyAccess(t)).rejects.toBeInstanceOf(TokenError);
    await expect(svc.verifyAccess('not.a.jwt')).rejects.toMatchObject({ reason: 'invalid' });
  });

  it('rejects alg=none tokens', async () => {
    const header = Buffer.from(JSON.stringify({ alg: 'none', typ: 'JWT' })).toString('base64url');
    const body = Buffer.from(
      JSON.stringify({
        sub: 'u',
        role: 'ADMIN',
        sv: 0,
        typ: 'access',
        iss: 'flaghub',
        exp: 9999999999,
      }),
    ).toString('base64url');
    await expect(svc.verifyAccess(`${header}.${body}.`)).rejects.toMatchObject({
      reason: 'invalid',
    });
  });

  it('keeps token types apart: an MFA token is not an access token and vice versa', async () => {
    const { token } = await svc.signMfa('u1');
    await expect(svc.verifyAccess(token)).rejects.toBeInstanceOf(TokenError);
    const access = await svc.signAccess({ sub: 'u1', role: 'PLAYER', tid: null, sv: 0 });
    await expect(svc.verifyMfa(access)).rejects.toBeInstanceOf(TokenError);
    // same key, wrong typ claim
    const sameKeyWrongTyp = await new SignJWT({ typ: 'access' })
      .setProtectedHeader({ alg: 'HS256' })
      .setSubject('u1')
      .setJti('j')
      .setIssuer('flaghub')
      .setExpirationTime('1m')
      .sign(new TextEncoder().encode(secrets.jwtMfaSecret));
    await expect(svc.verifyMfa(sameKeyWrongTyp)).rejects.toMatchObject({ reason: 'invalid' });
  });

  it('MFA tokens carry a unique jti', async () => {
    const a = await svc.signMfa('u1');
    const b = await svc.signMfa('u1');
    expect(a.jti).not.toBe(b.jti);
    await expect(svc.verifyMfa(a.token)).resolves.toEqual({ sub: 'u1', jti: a.jti });
  });

  it('rejects access tokens missing required claims', async () => {
    const t = await new SignJWT({ typ: 'access', role: 'PLAYER' })
      .setProtectedHeader({ alg: 'HS256' })
      .setSubject('u')
      .setIssuer('flaghub')
      .setExpirationTime('1m')
      .sign(new TextEncoder().encode(secrets.jwtAccessSecret));
    await expect(svc.verifyAccess(t)).rejects.toMatchObject({ reason: 'invalid' });
  });
});
