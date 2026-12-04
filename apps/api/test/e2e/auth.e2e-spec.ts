import { createTestApp, CSRF, refreshCookieFrom, type TestApp } from '../helpers/app';
import { login, PASSWORD, seedUser } from '../helpers/users';

describe('Auth (e2e)', () => {
  let t: TestApp;
  const register = (body: object) => t.http().post('/api/v1/auth/register').send(body);
  const valid = {
    email: 'alice@example.com',
    username: 'alice',
    password: PASSWORD,
    acceptTerms: true,
  };

  beforeAll(async () => {
    t = await createTestApp();
  });
  beforeEach(() => t.reset());
  afterAll(() => t.close());

  describe('register', () => {
    it('creates a user, hashes the password with argon2id and audits it', async () => {
      const res = await register(valid).expect(201);
      expect(res.body.user).toMatchObject({
        username: 'alice',
        email: 'alice@example.com',
        role: 'PLAYER',
        level: 1,
        totpEnabled: false,
      });
      expect(res.body.user).not.toHaveProperty('passwordHash');
      const row = await t.prisma.user.findUniqueOrThrow({ where: { username: 'alice' } });
      expect(row.passwordHash).toMatch(/^\$argon2id\$/);
      expect(row.passwordHash).not.toContain(PASSWORD);
      expect(row.acceptedTermsAt).toBeInstanceOf(Date);
      expect(
        await t.prisma.auditLog.count({ where: { action: 'REGISTER', actorId: row.id } }),
      ).toBe(1);
    });

    it('rejects duplicates case-insensitively with 409 and the offending field', async () => {
      await register(valid).expect(201);
      const byEmail = await register({
        ...valid,
        username: 'other',
        email: 'ALICE@example.com',
      }).expect(409);
      expect(byEmail.body).toMatchObject({ code: 'CONFLICT', details: [{ path: ['email'] }] });
      const byName = await register({ ...valid, email: 'x@example.com', username: 'ALICE' }).expect(
        409,
      );
      expect(byName.body.details[0].path).toEqual(['username']);
    });

    it('validates with the shared schema (400 with zod details)', async () => {
      const res = await register({
        ...valid,
        password: 'short',
        acceptTerms: false,
        username: 'a b',
      }).expect(400);
      const paths = res.body.details.map((d: { path: string[] }) => d.path[0]);
      expect(paths).toEqual(expect.arrayContaining(['password', 'acceptTerms', 'username']));
    });

    it('refuses registration when it is closed', async () => {
      await t.prisma.ctfConfig.create({ data: { name: 'CTF', registrationOpen: false } });
      await register(valid).expect(403);
    });

    it('ignores privilege fields such as role', async () => {
      const res = await register({ ...valid, role: 'ADMIN' }).expect(201);
      expect(res.body.user.role).toBe('PLAYER');
    });
  });

  describe('login', () => {
    beforeEach(() => seedUser(t, 'Bob'));

    it('logs in by username or email, case-insensitively, and sets a hardened refresh cookie', async () => {
      const res = await t
        .http()
        .post('/api/v1/auth/login')
        .send({ login: 'bob', password: PASSWORD })
        .expect(200);
      expect(res.body).toMatchObject({ user: { username: 'Bob' } });
      expect(typeof res.body.accessToken).toBe('string');
      const cookie = (res.headers['set-cookie'] as unknown as string[]).find((c) =>
        c.startsWith('fh_rt='),
      )!;
      expect(cookie).toMatch(/HttpOnly/);
      expect(cookie).toMatch(/Secure/);
      expect(cookie).toMatch(/SameSite=Strict/);
      expect(cookie).toMatch(/Path=\/api\/v1\/auth/);
      await t
        .http()
        .post('/api/v1/auth/login')
        .send({ login: 'BOB@TEST.IO', password: PASSWORD })
        .expect(200);
    });

    it('uses a generic error for wrong password and unknown user, and audits failures', async () => {
      const a = await t
        .http()
        .post('/api/v1/auth/login')
        .send({ login: 'bob', password: 'wrong' })
        .expect(401);
      const b = await t
        .http()
        .post('/api/v1/auth/login')
        .send({ login: 'nobody', password: 'wrong' })
        .expect(401);
      expect(a.body.message).toBe('Invalid credentials');
      expect(b.body.message).toBe('Invalid credentials');
      expect(await t.prisma.auditLog.count({ where: { action: 'LOGIN_FAIL' } })).toBe(2);
    });

    it('locks the account+IP after 5 failures, even for the right password', async () => {
      for (let i = 0; i < 5; i++)
        await t
          .http()
          .post('/api/v1/auth/login')
          .send({ login: 'bob', password: 'wrong' })
          .expect(401);
      const res = await t
        .http()
        .post('/api/v1/auth/login')
        .send({ login: 'bob', password: PASSWORD })
        .expect(429);
      expect(res.body.code).toBe('RATE_LIMITED');
      // another account from the same IP is not affected
      await seedUser(t, 'carol');
      await t
        .http()
        .post('/api/v1/auth/login')
        .send({ login: 'carol', password: PASSWORD })
        .expect(200);
    });

    it('resets the failure counter after a successful login', async () => {
      for (let i = 0; i < 4; i++)
        await t.http().post('/api/v1/auth/login').send({ login: 'bob', password: 'wrong' });
      await t
        .http()
        .post('/api/v1/auth/login')
        .send({ login: 'bob', password: PASSWORD })
        .expect(200);
      for (let i = 0; i < 4; i++)
        await t.http().post('/api/v1/auth/login').send({ login: 'bob', password: 'wrong' });
      await t
        .http()
        .post('/api/v1/auth/login')
        .send({ login: 'bob', password: PASSWORD })
        .expect(200);
    });

    it('refuses banned users with code BANNED', async () => {
      await seedUser(t, 'evil', { bannedAt: new Date() });
      const res = await t
        .http()
        .post('/api/v1/auth/login')
        .send({ login: 'evil', password: PASSWORD })
        .expect(401);
      expect(res.body.code).toBe('BANNED');
    });

    it('returns an MFA step instead of tokens when 2FA is enabled', async () => {
      await t.prisma.user.update({ where: { username: 'Bob' }, data: { totpEnabled: true } });
      const res = await t
        .http()
        .post('/api/v1/auth/login')
        .send({ login: 'bob', password: PASSWORD })
        .expect(200);
      expect(res.body).toEqual({ mfaRequired: true, mfaToken: expect.any(String) });
      expect(refreshCookieFrom(res)).toBeUndefined();
    });
  });

  describe('access tokens & /me', () => {
    it('returns the profile with team and level', async () => {
      const u = await seedUser(t, 'dave');
      const team = await t.prisma.team.create({
        data: { name: 'Red', slug: 'red', inviteCode: 'AAAAAAAAAAAA' },
      });
      await t.prisma.teamMember.create({
        data: { teamId: team.id, userId: u.id, role: 'CAPTAIN' },
      });
      await t.prisma.user.update({ where: { id: u.id }, data: { xp: 450 } });
      const { accessToken } = await login(t, 'dave');
      const res = await t
        .http()
        .get('/api/v1/auth/me')
        .set('Authorization', `Bearer ${accessToken}`)
        .expect(200);
      expect(res.body).toMatchObject({
        team: { name: 'Red', role: 'CAPTAIN' },
        xp: 450,
        level: 3,
        totpEnabled: false,
      });
    });

    it('rejects missing, malformed and forged tokens', async () => {
      await t.http().get('/api/v1/auth/me').expect(401);
      await t.http().get('/api/v1/auth/me').set('Authorization', 'Bearer abc').expect(401);
      await t.http().get('/api/v1/auth/me').set('Authorization', 'Token abc').expect(401);
    });
  });

  describe('refresh rotation', () => {
    beforeEach(() => seedUser(t, 'erin'));
    const refresh = (cookie: string | undefined, csrf = true) => {
      const r = t.http().post('/api/v1/auth/refresh');
      if (cookie) r.set('Cookie', `fh_rt=${cookie}`);
      if (csrf) r.set(CSRF);
      return r;
    };

    it('rotates the refresh token and issues a new access token', async () => {
      const { refresh: r1 } = await login(t, 'erin');
      const res = await refresh(r1).expect(200);
      const r2 = refreshCookieFrom(res);
      expect(r2).toBeDefined();
      expect(r2).not.toBe(r1);
      await t
        .http()
        .get('/api/v1/auth/me')
        .set('Authorization', `Bearer ${res.body.accessToken}`)
        .expect(200);
      await refresh(r2).expect(200);
    });

    it('requires the CSRF header', async () => {
      const { refresh: r1 } = await login(t, 'erin');
      await refresh(r1, false).expect(403);
    });

    it('detects reuse of a rotated token and revokes the whole family', async () => {
      const { refresh: r1 } = await login(t, 'erin');
      const r2 = refreshCookieFrom(await refresh(r1).expect(200));
      await refresh(r1).expect(401); // reuse of the old token
      await refresh(r2).expect(401); // the attacker's/legit sibling is dead too
      const reuse = await t.prisma.auditLog.findMany({ where: { action: 'REFRESH_TOKEN_REUSE' } });
      expect(reuse.length).toBeGreaterThanOrEqual(1);
      expect(reuse[0]!.actorId).toBe(
        (await t.prisma.user.findUniqueOrThrow({ where: { username: 'erin' } })).id,
      );
    });

    it('reuse in one family does not affect another session', async () => {
      const a = await login(t, 'erin');
      const b = await login(t, 'erin');
      await refresh(a.refresh).expect(200);
      await refresh(a.refresh).expect(401);
      await refresh(b.refresh).expect(200);
    });

    it('concurrent use of the same token lets at most one succeed', async () => {
      const { refresh: r1 } = await login(t, 'erin');
      const results = await Promise.all([refresh(r1), refresh(r1), refresh(r1)]);
      expect(results.filter((r) => r.status === 200).length).toBeLessThanOrEqual(1);
    });

    it('rejects unknown, missing and expired tokens and clears the cookie', async () => {
      const res = await refresh('nope').expect(401);
      expect(String(res.headers['set-cookie'])).toMatch(/fh_rt=;/);
      // No cookie at all is a guest: 204 with no body and no cookie change.
      const guest = await refresh(undefined).expect(204);
      expect(guest.text).toBe('');
      expect(guest.headers['set-cookie']).toBeUndefined();
      await refresh(undefined, false).expect(403);
      const { refresh: r1 } = await login(t, 'erin');
      await t.prisma.refreshToken.updateMany({ data: { expiresAt: new Date(Date.now() - 1000) } });
      await refresh(r1).expect(401);
    });

    it('refuses to refresh for a user banned after login', async () => {
      const { refresh: r1 } = await login(t, 'erin');
      await t.prisma.user.update({ where: { username: 'erin' }, data: { bannedAt: new Date() } });
      const res = await refresh(r1).expect(401);
      expect(res.body.code).toBe('BANNED');
    });

    it('stores only hashes of refresh tokens', async () => {
      const { refresh: r1 } = await login(t, 'erin');
      const rows = await t.prisma.refreshToken.findMany();
      expect(rows.every((r) => r.tokenHash !== r1 && /^[0-9a-f]{64}$/.test(r.tokenHash))).toBe(
        true,
      );
    });
  });

  describe('logout, password change & sessions', () => {
    beforeEach(() => seedUser(t, 'fred'));

    it('logout revokes the refresh token', async () => {
      const { refresh } = await login(t, 'fred');
      await t
        .http()
        .post('/api/v1/auth/logout')
        .set(CSRF)
        .set('Cookie', `fh_rt=${refresh}`)
        .expect(204);
      await t
        .http()
        .post('/api/v1/auth/refresh')
        .set(CSRF)
        .set('Cookie', `fh_rt=${refresh}`)
        .expect(401);
      await t.http().post('/api/v1/auth/logout').expect(403);
    });

    it('password change invalidates access tokens and other sessions, keeps the current one', async () => {
      const current = await login(t, 'fred');
      const other = await login(t, 'fred');
      await t
        .http()
        .post('/api/v1/auth/password')
        .set('Authorization', `Bearer ${current.accessToken}`)
        .set('Cookie', `fh_rt=${current.refresh}`)
        .send({ currentPassword: PASSWORD, newPassword: 'N3wPassword!x' })
        .expect(204);
      await t
        .http()
        .get('/api/v1/auth/me')
        .set('Authorization', `Bearer ${current.accessToken}`)
        .expect(401);
      await t
        .http()
        .post('/api/v1/auth/refresh')
        .set(CSRF)
        .set('Cookie', `fh_rt=${other.refresh}`)
        .expect(401);
      const res = await t
        .http()
        .post('/api/v1/auth/refresh')
        .set(CSRF)
        .set('Cookie', `fh_rt=${current.refresh}`)
        .expect(200);
      await t
        .http()
        .get('/api/v1/auth/me')
        .set('Authorization', `Bearer ${res.body.accessToken}`)
        .expect(200);
      await login(t, 'fred', 'N3wPassword!x');
      expect(await t.prisma.auditLog.count({ where: { action: 'PASSWORD_CHANGE' } })).toBe(1);
    });

    it('password change requires the current password', async () => {
      const { accessToken } = await login(t, 'fred');
      const res = await t
        .http()
        .post('/api/v1/auth/password')
        .set('Authorization', `Bearer ${accessToken}`)
        .send({ currentPassword: 'wrong', newPassword: 'N3wPassword!x' })
        .expect(400);
      expect(res.body.details[0].path).toEqual(['currentPassword']);
    });

    it('lists sessions (one per family, current flagged) and revokes one', async () => {
      const a = await login(t, 'fred');
      const b = await login(t, 'fred');
      await t
        .http()
        .post('/api/v1/auth/refresh')
        .set(CSRF)
        .set('Cookie', `fh_rt=${b.refresh}`)
        .expect(200);
      const list = await t
        .http()
        .get('/api/v1/auth/sessions')
        .set('Authorization', `Bearer ${a.accessToken}`)
        .set('Cookie', `fh_rt=${a.refresh}`)
        .expect(200);
      expect(list.body).toHaveLength(2);
      expect(list.body.filter((s: { current: boolean }) => s.current)).toHaveLength(1);
      const otherId = list.body.find((s: { current: boolean }) => !s.current).id;
      await t
        .http()
        .delete(`/api/v1/auth/sessions/${otherId}`)
        .set('Authorization', `Bearer ${a.accessToken}`)
        .expect(204);
      const after = await t
        .http()
        .get('/api/v1/auth/sessions')
        .set('Authorization', `Bearer ${a.accessToken}`)
        .expect(200);
      expect(after.body).toHaveLength(1);
    });

    it("cannot revoke another user's session (404) and validates ids", async () => {
      await seedUser(t, 'gail');
      const g = await login(t, 'gail');
      const f = await login(t, 'fred');
      const gSessions = await t
        .http()
        .get('/api/v1/auth/sessions')
        .set('Authorization', `Bearer ${g.accessToken}`)
        .expect(200);
      await t
        .http()
        .delete(`/api/v1/auth/sessions/${gSessions.body[0].id}`)
        .set('Authorization', `Bearer ${f.accessToken}`)
        .expect(404);
      await t
        .http()
        .delete('/api/v1/auth/sessions/not-a-uuid')
        .set('Authorization', `Bearer ${f.accessToken}`)
        .expect(400);
    });
  });
});
