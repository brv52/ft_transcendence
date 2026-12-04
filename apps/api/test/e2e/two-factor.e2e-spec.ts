import { totp } from '../../src/auth/totp';
import { createTestApp, CSRF, refreshCookieFrom, type TestApp } from '../helpers/app';
import { login, PASSWORD, seedUser } from '../helpers/users';

describe('Two-factor authentication (e2e)', () => {
  let t: TestApp;
  const bearer = (token: string) => ({ Authorization: `Bearer ${token}` });

  beforeAll(async () => {
    t = await createTestApp();
  });
  beforeEach(() => t.reset());
  afterAll(() => t.close());

  /** Enables 2FA for a fresh user; returns secret, recovery codes and the post-enable session. */
  async function enrolled(name = 'alice') {
    await seedUser(t, name);
    const s = await login(t, name);
    const setup = await t
      .http()
      .post('/api/v1/auth/2fa/setup')
      .set(bearer(s.accessToken))
      .expect(200);
    const secret: string = setup.body.secret;
    const enable = await t
      .http()
      .post('/api/v1/auth/2fa/enable')
      .set(bearer(s.accessToken))
      .set('Cookie', `fh_rt=${s.refresh}`)
      .send({ code: totp.generate(secret) })
      .expect(200);
    await t.redis.del(
      `totp:last:${(await t.prisma.user.findUniqueOrThrow({ where: { username: name } })).id}`,
    );
    return { secret, recoveryCodes: enable.body.recoveryCodes as string[], session: s };
  }

  const mfaToken = async (name = 'alice') =>
    (
      await t
        .http()
        .post('/api/v1/auth/login')
        .send({ login: name, password: PASSWORD })
        .expect(200)
    ).body.mfaToken as string;
  const verify = (body: object) => t.http().post('/api/v1/auth/2fa/verify').send(body);

  describe('setup & enable', () => {
    it('returns an otpauth URL, a QR data URL and the manual key; stores only ciphertext', async () => {
      await seedUser(t, 'bob');
      const { accessToken } = await login(t, 'bob');
      const res = await t
        .http()
        .post('/api/v1/auth/2fa/setup')
        .set(bearer(accessToken))
        .expect(200);
      expect(res.body.otpauthUrl).toMatch(/^otpauth:\/\/totp\/.*bob\?secret=[A-Z2-7]{32}.*issuer=/);
      expect(res.body.qrDataUrl).toMatch(/^data:image\/png;base64,/);
      const row = await t.prisma.user.findUniqueOrThrow({ where: { username: 'bob' } });
      expect(row.totpPendingEnc).toMatch(/^local:v1:/); // vault:v1: in production
      expect(row.totpPendingEnc).not.toContain(res.body.secret);
      expect(row.totpEnabled).toBe(false);
    });

    it('enable rejects a wrong code and requires setup first', async () => {
      await seedUser(t, 'carl');
      const { accessToken } = await login(t, 'carl');
      await t
        .http()
        .post('/api/v1/auth/2fa/enable')
        .set(bearer(accessToken))
        .send({ code: '123456' })
        .expect(400);
      await t.http().post('/api/v1/auth/2fa/setup').set(bearer(accessToken)).expect(200);
      const res = await t
        .http()
        .post('/api/v1/auth/2fa/enable')
        .set(bearer(accessToken))
        .send({ code: '000000' })
        .expect(400);
      expect(res.body.details[0].path).toEqual(['code']);
      await t
        .http()
        .post('/api/v1/auth/2fa/enable')
        .set(bearer(accessToken))
        .send({ code: '12' })
        .expect(400);
    });

    it('enable returns 10 recovery codes, moves the secret, invalidates the old access token', async () => {
      const { recoveryCodes, session } = await enrolled();
      expect(recoveryCodes).toHaveLength(10);
      const row = await t.prisma.user.findUniqueOrThrow({
        where: { username: 'alice' },
        include: { recoveryCodes: true },
      });
      expect(row).toMatchObject({ totpEnabled: true, totpPendingEnc: null });
      expect(row.totpSecretEnc).toMatch(/^local:v1:/);
      expect(row.recoveryCodes).toHaveLength(10);
      expect(row.recoveryCodes.every((c) => c.codeHash.startsWith('$argon2id$'))).toBe(true);
      await t.http().get('/api/v1/auth/me').set(bearer(session.accessToken)).expect(401);
      // the current session survives (silent refresh), others would be revoked
      await t
        .http()
        .post('/api/v1/auth/refresh')
        .set(CSRF)
        .set('Cookie', `fh_rt=${session.refresh}`)
        .expect(200);
      expect(await t.prisma.auditLog.count({ where: { action: 'TOTP_ENABLE' } })).toBe(1);
    });

    it('cannot set up twice once enabled', async () => {
      const { session } = await enrolled();
      const fresh = await t
        .http()
        .post('/api/v1/auth/refresh')
        .set(CSRF)
        .set('Cookie', `fh_rt=${session.refresh}`)
        .expect(200);
      await t.http().post('/api/v1/auth/2fa/setup').set(bearer(fresh.body.accessToken)).expect(409);
    });
  });

  describe('login with MFA', () => {
    it('completes login with a valid TOTP code and sets the refresh cookie', async () => {
      const { secret } = await enrolled();
      const res = await verify({ mfaToken: await mfaToken(), code: totp.generate(secret) }).expect(
        200,
      );
      expect(res.body).toMatchObject({
        accessToken: expect.any(String),
        user: { username: 'alice', totpEnabled: true },
      });
      expect(refreshCookieFrom(res)).toBeDefined();
      await t.http().get('/api/v1/auth/me').set(bearer(res.body.accessToken)).expect(200);
    });

    it('rejects a replayed code (same time-step) even with a new mfaToken', async () => {
      const { secret } = await enrolled();
      const code = totp.generate(secret);
      await verify({ mfaToken: await mfaToken(), code }).expect(200);
      await verify({ mfaToken: await mfaToken(), code }).expect(400);
    });

    it('mfaToken is single use', async () => {
      const { secret } = await enrolled();
      const token = await mfaToken();
      await verify({ mfaToken: token, code: totp.generate(secret) }).expect(200);
      await verify({ mfaToken: token, code: totp.generate(secret) }).expect(401);
    });

    it('allows at most 5 attempts per mfaToken', async () => {
      const { secret } = await enrolled();
      const token = await mfaToken();
      for (let i = 0; i < 5; i++) await verify({ mfaToken: token, code: '000000' }).expect(400);
      const res = await verify({ mfaToken: token, code: totp.generate(secret) }).expect(401);
      expect(res.body.message).toMatch(/Too many attempts|expired/);
      expect(await t.prisma.auditLog.count({ where: { action: 'MFA_FAIL' } })).toBe(5);
    });

    it('rejects forged, garbage and access tokens as mfaToken', async () => {
      const { session } = await enrolled();
      await verify({ mfaToken: 'garbage', code: '123456' }).expect(401);
      await verify({ mfaToken: session.accessToken, code: '123456' }).expect(401);
    });

    it('accepts each recovery code exactly once (case-insensitive input)', async () => {
      const { recoveryCodes } = await enrolled();
      const code = recoveryCodes[0]!;
      await verify({ mfaToken: await mfaToken(), recoveryCode: code.toLowerCase() }).expect(200);
      await verify({ mfaToken: await mfaToken(), recoveryCode: code }).expect(400);
      await verify({ mfaToken: await mfaToken(), recoveryCode: recoveryCodes[1] }).expect(200);
      expect(await t.prisma.recoveryCode.count({ where: { usedAt: { not: null } } })).toBe(2);
    });

    it('requires exactly one of code / recoveryCode', async () => {
      await enrolled();
      await verify({ mfaToken: await mfaToken() }).expect(400);
    });

    it('refuses a user banned between password and MFA steps', async () => {
      const { secret } = await enrolled();
      const token = await mfaToken();
      await t.prisma.user.update({ where: { username: 'alice' }, data: { bannedAt: new Date() } });
      const res = await verify({ mfaToken: token, code: totp.generate(secret) }).expect(401);
      expect(res.body.code).toBe('BANNED');
    });
  });

  describe('disable & regenerate', () => {
    async function freshSession(secret: string) {
      const res = await verify({ mfaToken: await mfaToken(), code: totp.generate(secret) }).expect(
        200,
      );
      await t.redis.del(`totp:last:${res.body.user.id}`);
      return res.body.accessToken as string;
    }

    it('regenerating recovery codes invalidates the old ones', async () => {
      const { secret, recoveryCodes } = await enrolled();
      const access = await freshSession(secret);
      const res = await t
        .http()
        .post('/api/v1/auth/2fa/recovery-codes')
        .set(bearer(access))
        .send({ code: totp.generate(secret) })
        .expect(200);
      expect(res.body.recoveryCodes).toHaveLength(10);
      await verify({ mfaToken: await mfaToken(), recoveryCode: recoveryCodes[0] }).expect(400);
      await verify({ mfaToken: await mfaToken(), recoveryCode: res.body.recoveryCodes[0] }).expect(
        200,
      );
    });

    it('disable requires the password and a current code', async () => {
      const { secret } = await enrolled();
      const access = await freshSession(secret);
      await t
        .http()
        .post('/api/v1/auth/2fa/disable')
        .set(bearer(access))
        .send({ password: 'wrong', code: totp.generate(secret) })
        .expect(400);
      await t
        .http()
        .post('/api/v1/auth/2fa/disable')
        .set(bearer(access))
        .send({ password: PASSWORD, code: '000000' })
        .expect(400);
      await t
        .http()
        .post('/api/v1/auth/2fa/disable')
        .set(bearer(access))
        .send({ password: PASSWORD, code: totp.generate(secret) })
        .expect(204);
      const row = await t.prisma.user.findUniqueOrThrow({ where: { username: 'alice' } });
      expect(row).toMatchObject({ totpEnabled: false, totpSecretEnc: null });
      expect(await t.prisma.recoveryCode.count()).toBe(0);
      // plain password login works again
      const res = await t
        .http()
        .post('/api/v1/auth/login')
        .send({ login: 'alice', password: PASSWORD })
        .expect(200);
      expect(res.body.accessToken).toBeDefined();
    });

    it('disable/regenerate when 2FA is off → 409', async () => {
      await seedUser(t, 'dan');
      const { accessToken } = await login(t, 'dan');
      await t
        .http()
        .post('/api/v1/auth/2fa/disable')
        .set(bearer(accessToken))
        .send({ password: PASSWORD, code: '123456' })
        .expect(409);
      await t
        .http()
        .post('/api/v1/auth/2fa/recovery-codes')
        .set(bearer(accessToken))
        .send({ code: '123456' })
        .expect(409);
    });
  });
});
