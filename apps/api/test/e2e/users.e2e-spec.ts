import { levelForXp } from '@flaghub/shared';
import { createTestApp, CSRF, type TestApp } from '../helpers/app';
import { actor, login, PASSWORD, seedUser } from '../helpers/users';

describe('Users (e2e)', () => {
  let t: TestApp;

  beforeAll(async () => {
    t = await createTestApp();
  });
  beforeEach(() => t.reset());
  afterAll(() => t.close());

  describe('public directory & profiles', () => {
    it('lists users by xp with search and pagination, hiding banned users and private fields', async () => {
      const a = await seedUser(t, 'alice');
      await seedUser(t, 'bob');
      await seedUser(t, 'evil', { bannedAt: new Date() });
      await t.prisma.user.update({ where: { id: a.id }, data: { xp: 500 } });
      const res = await t.http().get('/api/v1/users').expect(200);
      expect(res.body.total).toBe(2);
      expect(res.body.items.map((u: { username: string }) => u.username)).toEqual(['alice', 'bob']);
      expect(res.body.items[0]).toEqual({
        id: a.id,
        username: 'alice',
        avatarUrl: null,
        team: null,
        xp: 500,
        level: levelForXp(500),
      });
      expect(JSON.stringify(res.body)).not.toMatch(/email|passwordHash/);
      const q = await t.http().get('/api/v1/users?q=BO&pageSize=1').expect(200);
      expect(q.body).toMatchObject({ total: 1, pageSize: 1, items: [{ username: 'bob' }] });
      await t.http().get('/api/v1/users?pageSize=500').expect(400);
    });

    it('shows a public profile with team, level progress and achievements; banned → 404', async () => {
      const a = await actor(t, 'alice');
      await t.http().post('/api/v1/teams').set(a.auth).send({ name: 'Red Team' }).expect(201);
      const ach = await t.prisma.achievement.create({
        data: { code: 'FIRST_SOLVE', name: 'Hello', description: 'd', icon: 'flag' },
      });
      await t.prisma.userAchievement.create({ data: { userId: a.user.id, achievementId: ach.id } });
      const res = await t.http().get('/api/v1/users/ALICE').expect(200);
      expect(res.body).toMatchObject({
        username: 'alice',
        level: 1,
        xpForNext: expect.any(Number),
        team: { name: 'Red Team', role: 'CAPTAIN' },
        achievements: [{ code: 'FIRST_SOLVE' }],
        solves: [],
      });
      expect(res.body).not.toHaveProperty('email');
      await seedUser(t, 'evil', { bannedAt: new Date() });
      await t.http().get('/api/v1/users/evil').expect(404);
      await t.http().get('/api/v1/users/nobody').expect(404);
    });
  });

  describe('PATCH /users/me', () => {
    it('updates username, bio and country (normalized), rejects taken usernames', async () => {
      const a = await actor(t, 'alice');
      await seedUser(t, 'bob');
      const res = await t
        .http()
        .patch('/api/v1/users/me')
        .set(a.auth)
        .send({ username: 'alice2', bio: 'hi', country: 'fr' })
        .expect(200);
      expect(res.body).toMatchObject({ username: 'alice2', bio: 'hi', country: 'FR' });
      const dup = await t
        .http()
        .patch('/api/v1/users/me')
        .set(a.auth)
        .send({ username: 'BOB' })
        .expect(409);
      expect(dup.body.details[0].path).toEqual(['username']);
      await t
        .http()
        .patch('/api/v1/users/me')
        .set(a.auth)
        .send({ bio: null, country: null })
        .expect(200);
    });

    it('rejects unknown fields (no mass assignment of role/xp) and invalid values', async () => {
      const a = await actor(t, 'alice');
      await t.http().patch('/api/v1/users/me').set(a.auth).send({ role: 'ADMIN' }).expect(400);
      await t.http().patch('/api/v1/users/me').set(a.auth).send({ xp: 99999 }).expect(400);
      await t.http().patch('/api/v1/users/me').set(a.auth).send({ country: 'FRA' }).expect(400);
      await t
        .http()
        .patch('/api/v1/users/me')
        .set(a.auth)
        .send({ bio: 'x'.repeat(281) })
        .expect(400);
      expect((await t.prisma.user.findUniqueOrThrow({ where: { id: a.user.id } })).role).toBe(
        'PLAYER',
      );
    });
  });

  describe('DELETE /users/me', () => {
    it('requires the password', async () => {
      const a = await actor(t, 'alice');
      await t.http().delete('/api/v1/users/me').set(a.auth).send({ password: 'wrong' }).expect(400);
      await t.http().delete('/api/v1/users/me').set(a.auth).send({}).expect(400);
    });

    it('anonymizes the account, kills sessions and frees the original username/email', async () => {
      const a = await actor(t, 'alice');
      const { refresh } = await login(t, 'alice');
      await t
        .http()
        .delete('/api/v1/users/me')
        .set(a.auth)
        .send({ password: PASSWORD })
        .expect(204);
      const row = await t.prisma.user.findUniqueOrThrow({ where: { id: a.user.id } });
      expect(row.username).toMatch(/^deleted-[0-9a-f]{8}$/);
      expect(row.email).toBe(`deleted-${a.user.id}@deleted.invalid`);
      expect(row.bio).toBeNull();
      await t.http().get('/api/v1/auth/me').set(a.auth).expect(401);
      await t
        .http()
        .post('/api/v1/auth/refresh')
        .set(CSRF)
        .set('Cookie', `fh_rt=${refresh}`)
        .expect(401);
      await t
        .http()
        .post('/api/v1/auth/login')
        .send({ login: 'alice', password: PASSWORD })
        .expect(401);
      await t
        .http()
        .post('/api/v1/auth/register')
        .send({ email: 'alice@test.io', username: 'alice', password: PASSWORD, acceptTerms: true })
        .expect(201);
      expect(await t.prisma.auditLog.count({ where: { action: 'USER_DELETE_SELF' } })).toBe(1);
    });

    it('keeps team solves: a deleted captain hands over captaincy', async () => {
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
      await t
        .http()
        .delete('/api/v1/users/me')
        .set(a.auth)
        .send({ password: PASSWORD })
        .expect(204);
      expect(await t.prisma.teamMember.findUnique({ where: { userId: b.user.id } })).toMatchObject({
        role: 'CAPTAIN',
      });
      expect(await t.prisma.teamMember.findUnique({ where: { userId: a.user.id } })).toBeNull();
    });
  });
});
