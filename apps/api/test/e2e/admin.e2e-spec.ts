import { totp } from '../../src/auth/totp';
import { createTestApp, CSRF, type TestApp } from '../helpers/app';
import { actor, type Actor, login, PASSWORD, seedUser } from '../helpers/users';

describe('Admin & permission matrix (e2e)', () => {
  let t: TestApp;
  let root: Actor;

  beforeAll(async () => {
    t = await createTestApp();
  });
  beforeEach(async () => {
    await t.reset();
    root = await actor(t, 'root', { role: 'ADMIN' });
  });
  afterAll(() => t.close());

  const admin = (method: 'get' | 'post' | 'patch' | 'delete', path: string, who: Actor = root) =>
    t.http()[method](`/api/v1/admin${path}`).set(who.auth);

  describe('§9 matrix: admin-only endpoints', () => {
    const endpoints: ['get' | 'post' | 'patch' | 'delete', string][] = [
      ['get', '/users'],
      ['post', '/users'],
      ['patch', '/users/00000000-0000-4000-8000-000000000000'],
      ['delete', '/users/00000000-0000-4000-8000-000000000000'],
      ['post', '/users/00000000-0000-4000-8000-000000000000/2fa/reset'],
      ['get', '/audit-logs'],
    ];

    it.each(endpoints)('%s %s: guest 401, player 403, author 403', async (method, path) => {
      const player = await actor(t, 'player');
      const author = await actor(t, 'author', { role: 'AUTHOR' });
      await t.http()[method](`/api/v1/admin${path}`).expect(401);
      await admin(method, path, player).expect(403);
      await admin(method, path, author).expect(403);
    });

    it('a demoted admin loses access immediately (role claim invalidated)', async () => {
      const other = await actor(t, 'other', { role: 'ADMIN' });
      await admin('patch', `/users/${other.user.id}`).send({ role: 'PLAYER' }).expect(200);
      await admin('get', '/users', other).expect(401);
      const fresh = await login(t, 'other');
      await t
        .http()
        .get('/api/v1/admin/users')
        .set('Authorization', `Bearer ${fresh.accessToken}`)
        .expect(403);
    });

    it('a promoted user gains access after re-authentication', async () => {
      const p = await actor(t, 'player');
      await admin('patch', `/users/${p.user.id}`).send({ role: 'ADMIN' }).expect(200);
      await admin('get', '/users', p).expect(401); // old token (role=PLAYER) revoked
      const fresh = await login(t, 'player');
      await t
        .http()
        .get('/api/v1/admin/users')
        .set('Authorization', `Bearer ${fresh.accessToken}`)
        .expect(200);
    });
  });

  describe('user management', () => {
    it('lists with filters (role, banned, q) and pagination', async () => {
      await seedUser(t, 'alice');
      await seedUser(t, 'bob', { role: 'AUTHOR' });
      await seedUser(t, 'evil', { bannedAt: new Date() });
      const all = await admin('get', '/users').expect(200);
      expect(all.body.total).toBe(4);
      expect(all.body.items[0]).toHaveProperty('email');
      expect(JSON.stringify(all.body)).not.toMatch(/passwordHash|totpSecretEnc/);
      expect(
        (await admin('get', '/users?role=AUTHOR').expect(200)).body.items.map(
          (u: { username: string }) => u.username,
        ),
      ).toEqual(['bob']);
      expect((await admin('get', '/users?banned=true').expect(200)).body.items[0].username).toBe(
        'evil',
      );
      expect((await admin('get', '/users?banned=false').expect(200)).body.total).toBe(3);
      expect((await admin('get', '/users?q=test.io').expect(200)).body.total).toBe(4);
      await admin('get', '/users?role=GOD').expect(400);
    });

    it('creates users with a role (audited), rejecting duplicates and weak passwords', async () => {
      const res = await admin('post', '/users')
        .send({ email: 'new@x.io', username: 'newbie', password: PASSWORD, role: 'AUTHOR' })
        .expect(201);
      expect(res.body).toMatchObject({
        username: 'newbie',
        role: 'AUTHOR',
        banned: null,
        team: null,
      });
      await login(t, 'newbie');
      await admin('post', '/users')
        .send({ email: 'NEW@x.io', username: 'other', password: PASSWORD })
        .expect(409);
      await admin('post', '/users')
        .send({ email: 'z@x.io', username: 'zed', password: 'weak' })
        .expect(400);
      expect(
        await t.prisma.auditLog.count({ where: { action: 'USER_CREATE', actorId: root.user.id } }),
      ).toBe(1);
    });

    it('bans: immediate 401 BANNED on the old token, refresh revoked, login refused; unban restores', async () => {
      const p = await actor(t, 'player');
      const { refresh } = await login(t, 'player');
      const res = await admin('patch', `/users/${p.user.id}`)
        .send({ banned: { reason: 'flag sharing' } })
        .expect(200);
      expect(res.body.banned).toMatchObject({ reason: 'flag sharing' });
      const me = await t.http().get('/api/v1/auth/me').set(p.auth).expect(401);
      expect(me.body.code).toBe('BANNED');
      await t
        .http()
        .post('/api/v1/auth/refresh')
        .set(CSRF)
        .set('Cookie', `fh_rt=${refresh}`)
        .expect(401);
      expect(
        (await t.http().post('/api/v1/auth/login').send({ login: 'player', password: PASSWORD }))
          .body.code,
      ).toBe('BANNED');
      await admin('patch', `/users/${p.user.id}`).send({ banned: null }).expect(200);
      await login(t, 'player');
      const actions = (
        await t.prisma.auditLog.findMany({
          where: { targetId: p.user.id },
          orderBy: { createdAt: 'asc' },
        })
      ).map((a) => a.action);
      expect(actions).toEqual(expect.arrayContaining(['USER_BAN', 'USER_UNBAN']));
    });

    it('updating the ban reason of a banned user keeps the original ban time', async () => {
      const p = await seedUser(t, 'player', { bannedAt: new Date('2026-01-01T00:00:00Z') });
      const res = await admin('patch', `/users/${p.id}`)
        .send({ banned: { reason: 'updated' } })
        .expect(200);
      expect(res.body.banned).toEqual({ at: '2026-01-01T00:00:00.000Z', reason: 'updated' });
    });

    it('admins cannot change their own role, ban or delete themselves', async () => {
      await admin('patch', `/users/${root.user.id}`).send({ role: 'PLAYER' }).expect(400);
      await admin('patch', `/users/${root.user.id}`)
        .send({ banned: { reason: 'oops' } })
        .expect(400);
      await admin('delete', `/users/${root.user.id}`).expect(400);
      // editing own email is fine
      await admin('patch', `/users/${root.user.id}`).send({ email: 'root2@test.io' }).expect(200);
    });

    it('edits email/username with conflict handling; empty patch is 400; unknown id 404', async () => {
      const p = await seedUser(t, 'player');
      await seedUser(t, 'taken');
      await admin('patch', `/users/${p.id}`).send({ username: 'TAKEN' }).expect(409);
      await admin('patch', `/users/${p.id}`).send({}).expect(400);
      await admin('patch', '/users/00000000-0000-4000-8000-000000000000')
        .send({ username: 'xyz' })
        .expect(404);
      const ok = await admin('patch', `/users/${p.id}`).send({ username: 'renamed' }).expect(200);
      expect(ok.body.username).toBe('renamed');
    });

    it('hard-deletes a user (cascade), handing captaincy over; audited', async () => {
      const a = await actor(t, 'alice');
      const b = await actor(t, 'bob');
      const team = (
        await t.http().post('/api/v1/teams').set(a.auth).send({ name: 'Red Team' }).expect(201)
      ).body;
      await t
        .http()
        .post('/api/v1/teams/join')
        .set(b.auth)
        .send({ inviteCode: team.inviteCode })
        .expect(200);
      await admin('delete', `/users/${a.user.id}`).expect(204);
      expect(await t.prisma.user.findUnique({ where: { id: a.user.id } })).toBeNull();
      expect(await t.prisma.teamMember.findUnique({ where: { userId: b.user.id } })).toMatchObject({
        role: 'CAPTAIN',
      });
      expect(await t.prisma.auditLog.count({ where: { action: 'USER_DELETE' } })).toBe(1);
      await admin('delete', `/users/${a.user.id}`).expect(404);
    });

    it('resets 2FA of a user (sessions revoked, plain login works again)', async () => {
      const p = await actor(t, 'player');
      await admin('post', `/users/${p.user.id}/2fa/reset`).expect(409);
      const setup = await t.http().post('/api/v1/auth/2fa/setup').set(p.auth).expect(200);
      await t
        .http()
        .post('/api/v1/auth/2fa/enable')
        .set(p.auth)
        .send({ code: totp.generate(setup.body.secret) })
        .expect(200);
      expect(
        (await t.http().post('/api/v1/auth/login').send({ login: 'player', password: PASSWORD }))
          .body.mfaRequired,
      ).toBe(true);
      await admin('post', `/users/${p.user.id}/2fa/reset`).expect(204);
      const res = await t
        .http()
        .post('/api/v1/auth/login')
        .send({ login: 'player', password: PASSWORD })
        .expect(200);
      expect(res.body.accessToken).toBeDefined();
      expect(await t.prisma.recoveryCode.count({ where: { userId: p.user.id } })).toBe(0);
      expect(await t.prisma.auditLog.count({ where: { action: 'USER_2FA_RESET' } })).toBe(1);
    });
  });

  describe('audit logs', () => {
    it('lists newest first with actor info and filters by action, actor and date range', async () => {
      const p = await seedUser(t, 'player');
      await admin('patch', `/users/${p.id}`)
        .send({ banned: { reason: 'x' } })
        .expect(200);
      await t
        .http()
        .post('/api/v1/auth/login')
        .send({ login: 'nobody', password: 'x' })
        .expect(401);
      const all = await admin('get', '/audit-logs').expect(200);
      expect(all.body.items[0].action).toBe('LOGIN_FAIL');
      const bans = await admin('get', '/audit-logs?action=USER_BAN').expect(200);
      expect(bans.body.items).toEqual([
        expect.objectContaining({
          action: 'USER_BAN',
          actor: { id: root.user.id, username: 'root' },
          targetId: p.id,
        }),
      ]);
      const byActor = await admin('get', `/audit-logs?actorId=${root.user.id}`).expect(200);
      expect(
        byActor.body.items.every((i: { actor: { id: string } }) => i.actor.id === root.user.id),
      ).toBe(true);
      const future = await admin('get', '/audit-logs?from=2999-01-01').expect(200);
      expect(future.body.total).toBe(0);
      const past = await admin('get', '/audit-logs?to=2000-01-01').expect(200);
      expect(past.body.total).toBe(0);
      await admin('get', '/audit-logs?actorId=nope').expect(400);
    });
  });
});
