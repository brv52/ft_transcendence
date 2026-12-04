import { ACHIEVEMENTS, categoryMasterAchievement, solveXp } from '@flaghub/shared';
import { AchievementsService } from '../../src/achievements/achievements.service';
import { totp } from '../../src/auth/totp';
import { createTestApp, type TestApp } from '../helpers/app';
import { category, seedChallenge } from '../helpers/challenges';
import { actor, type Actor, login, teamActor } from '../helpers/users';

describe('Achievements and gamification (e2e)', () => {
  let t: TestApp;

  beforeAll(async () => {
    t = await createTestApp();
  });
  beforeEach(async () => {
    await t.reset();
    await t.prisma.achievement.createMany({ data: [...ACHIEVEMENTS] });
  });
  afterAll(() => t.close());

  const codesOf = async (userId: string) =>
    (
      await t.prisma.userAchievement.findMany({
        where: { userId },
        include: { achievement: true },
      })
    )
      .map((u) => u.achievement.code)
      .sort();
  const xpOf = async (userId: string) =>
    (await t.prisma.user.findUniqueOrThrow({ where: { id: userId } })).xp;
  const submit = (a: Actor, challengeId: string, flag = 'FLAG{test}') =>
    t
      .http()
      .post(`/api/v1/challenges/${challengeId}/submit`)
      .set(a.auth)
      .send({ flag })
      .expect(200);

  it('creating or joining a team unlocks TEAM_PLAYER once, with XP, an XP event and a notification', async () => {
    const cap = await teamActor(t, 'cap');
    expect(await codesOf(cap.user.id)).toEqual(['TEAM_PLAYER']);
    expect(await xpOf(cap.user.id)).toBe(10);
    expect(
      await t.prisma.xpEvent.count({ where: { userId: cap.user.id, reason: 'ACHIEVEMENT' } }),
    ).toBe(1);
    expect(
      await t.prisma.notification.findFirst({
        where: { userId: cap.user.id, type: 'ACHIEVEMENT' },
      }),
    ).toMatchObject({ payload: expect.objectContaining({ code: 'TEAM_PLAYER', xpReward: 10 }) });

    const bob = await actor(t, 'bob');
    await t
      .http()
      .post('/api/v1/teams/join')
      .set(bob.auth)
      .send({ inviteCode: cap.inviteCode })
      .expect(200);
    expect(await codesOf(bob.user.id)).toEqual(['TEAM_PLAYER']);
    // Leaving and joining again does not award it twice.
    await t
      .http()
      .delete(`/api/v1/teams/${cap.teamId}/members/${bob.user.id}`)
      .set(bob.auth)
      .expect(204);
    await t
      .http()
      .post('/api/v1/teams/join')
      .set(bob.auth)
      .send({ inviteCode: cap.inviteCode })
      .expect(200);
    expect(await xpOf(bob.user.id)).toBe(10);
  });

  it('a first solve that is a first blood unlocks FIRST_SOLVE and FIRST_BLOOD on top of the solve XP', async () => {
    const cap = await teamActor(t, 'cap');
    const ch = await seedChallenge(t);
    const res = await submit(cap, ch.id);
    expect(res.body).toMatchObject({ correct: true, firstBlood: true });
    expect(await codesOf(cap.user.id)).toEqual(['FIRST_BLOOD', 'FIRST_SOLVE', 'TEAM_PLAYER']);
    expect(await xpOf(cap.user.id)).toBe(10 + solveXp(res.body.points) + 50 + 25 + 100);

    const progress = await t.http().get('/api/v1/users/me/progress').set(cap.auth).expect(200);
    expect(progress.body).toMatchObject({ xp: await xpOf(cap.user.id), level: expect.any(Number) });
    expect(progress.body.recentXp.map((e: { reason: string }) => e.reason)).toEqual(
      expect.arrayContaining(['SOLVE', 'FIRST_BLOOD', 'ACHIEVEMENT']),
    );
    expect(progress.body.recentXp).toHaveLength(5);

    const listed = await t.http().get('/api/v1/users/cap/achievements').expect(200);
    expect(listed.body.map((a: { code: string }) => a.code).sort()).toEqual([
      'FIRST_BLOOD',
      'FIRST_SOLVE',
      'TEAM_PLAYER',
    ]);
    expect(listed.body[0]).toEqual({
      code: expect.any(String),
      name: expect.any(String),
      description: expect.any(String),
      icon: expect.any(String),
      tier: expect.stringMatching(/bronze|silver|gold/),
      xpReward: expect.any(Number),
      unlockedAt: expect.any(String),
    });
  });

  it('NO_HINTS for a HARD solve without hints, but not when the team unlocked one', async () => {
    const a = await teamActor(t, 'alice');
    const b = await teamActor(t, 'bob');
    const hard = await seedChallenge(t, { difficulty: 'HARD' });
    const hint = await t.prisma.hint.create({
      data: { challengeId: hard.id, content: 'x', cost: 0 },
    });
    await t.prisma.hintUnlock.create({
      data: { hintId: hint.id, teamId: b.teamId, userId: b.user.id },
    });
    await submit(a, hard.id);
    await submit(b, hard.id);
    expect(await codesOf(a.user.id)).toContain('NO_HINTS');
    expect(await codesOf(b.user.id)).not.toContain('NO_HINTS');
  });

  it('SPEEDRUN when solved within 10 minutes of starting the instance', async () => {
    const a = await teamActor(t, 'alice');
    const b = await teamActor(t, 'bob');
    const ch = await seedChallenge(t, {
      instanceType: 'HTTP',
      imageName: 'flaghub/chal-x:1',
      internalPort: 80,
    });
    const instance = (teamId: string, userId: string, minutesAgo: number) =>
      t.prisma.instance.create({
        data: {
          challengeId: ch.id,
          teamId,
          startedById: userId,
          status: 'STOPPED',
          expiresAt: new Date(),
          createdAt: new Date(Date.now() - minutesAgo * 60_000),
        },
      });
    await instance(a.teamId, a.user.id, 5);
    await instance(b.teamId, b.user.id, 15);
    await submit(a, ch.id);
    await submit(b, ch.id);
    expect(await codesOf(a.user.id)).toContain('SPEEDRUN');
    expect(await codesOf(b.user.id)).not.toContain('SPEEDRUN');
  });

  it('CATEGORY_MASTER goes to the solver who completes the team set of a 3+ category', async () => {
    const cat = await category(t, 'crypto');
    await t.prisma.achievement.create({ data: categoryMasterAchievement(cat) });
    const cap = await teamActor(t, 'cap');
    const bob = await actor(t, 'bob');
    await t
      .http()
      .post('/api/v1/teams/join')
      .set(bob.auth)
      .send({ inviteCode: cap.inviteCode })
      .expect(200);
    const chs = [];
    for (let i = 0; i < 3; i++) chs.push(await seedChallenge(t, { categoryId: cat.id }));
    await seedChallenge(t, { categoryId: cat.id, state: 'DRAFT' });
    await submit(cap, chs[0]!.id);
    await submit(bob, chs[1]!.id);
    expect(await codesOf(bob.user.id)).not.toContain('CATEGORY_MASTER_CRYPTO');
    await submit(bob, chs[2]!.id);
    expect(await codesOf(bob.user.id)).toContain('CATEGORY_MASTER_CRYPTO');
    expect(await codesOf(cap.user.id)).not.toContain('CATEGORY_MASTER_CRYPTO');
  });

  it('enabling 2FA unlocks SECURE', async () => {
    const a = await actor(t, 'alice');
    const s = await login(t, 'alice');
    const setup = await t.http().post('/api/v1/auth/2fa/setup').set(a.auth).expect(200);
    await t
      .http()
      .post('/api/v1/auth/2fa/enable')
      .set(a.auth)
      .set('Cookie', `fh_rt=${s.refresh}`)
      .send({ code: totp.generate(setup.body.secret) })
      .expect(200);
    expect(await codesOf(a.user.id)).toEqual(['SECURE']);
  });

  it('admins earn nothing; concurrent evaluations award once; missing rows are skipped', async () => {
    const admin = await actor(t, 'root', { role: 'ADMIN' });
    const svc = t.app.get(AchievementsService);
    expect(await svc.evaluate(admin.user.id, { kind: 'team_join' })).toEqual([]);

    const a = await actor(t, 'alice');
    const results = await Promise.all(
      Array.from({ length: 5 }, () => svc.evaluate(a.user.id, { kind: 'team_join' })),
    );
    expect(results.flat()).toEqual(['TEAM_PLAYER']);
    expect(await xpOf(a.user.id)).toBe(10);

    await t.prisma.achievement.deleteMany({ where: { code: 'SECURE' } });
    expect(await svc.evaluate(a.user.id, { kind: 'twofa_enable' })).toEqual([]);
    expect(await svc.evaluate(a.user.id, { kind: 'solve', challengeId: a.user.id })).toEqual([]);
    expect(
      await svc.evaluate('00000000-0000-0000-0000-000000000000', { kind: 'team_join' }),
    ).toEqual([]);
  });

  it('a failing evaluation never breaks the triggering action', async () => {
    const svc = t.app.get(AchievementsService);
    const spy = jest
      .spyOn(t.prisma.achievement, 'findMany')
      .mockRejectedValueOnce(new Error('db hiccup'));
    const res = await t
      .http()
      .post('/api/v1/teams')
      .set((await actor(t, 'alice')).auth)
      .send({ name: 'Blue' });
    expect(res.status).toBe(201);
    spy.mockRestore();
    expect(svc).toBeDefined();
  });

  it('GET /achievements lists every achievement with the unlock share of eligible players', async () => {
    await teamActor(t, 'alice');
    await actor(t, 'bob');
    await actor(t, 'root', { role: 'ADMIN' });
    const res = await t.http().get('/api/v1/achievements').expect(200);
    expect(res.body).toHaveLength(ACHIEVEMENTS.length);
    expect(res.body.find((a: { code: string }) => a.code === 'TEAM_PLAYER')).toMatchObject({
      unlockedCount: 1,
      unlockPct: 50,
    });
    expect(res.body.find((a: { code: string }) => a.code === 'SECURE')).toMatchObject({
      unlockedCount: 0,
      unlockPct: 0,
    });
  });

  it('GET /users/:username/achievements: 404 for unknown and banned users', async () => {
    await t.http().get('/api/v1/users/nobody/achievements').expect(404);
    const a = await actor(t, 'alice');
    await t.prisma.user.update({ where: { id: a.user.id }, data: { bannedAt: new Date() } });
    await t.http().get('/api/v1/users/alice/achievements').expect(404);
    await t.http().get('/api/v1/users/me/progress').expect(401);
  });

  it('GET /leaderboard/users is cached for 3 s and computed once per burst', async () => {
    const a = await actor(t, 'alice');
    await t.prisma.user.update({ where: { id: a.user.id }, data: { xp: 10 } });
    const spy = jest.spyOn(t.prisma.user, 'findMany');
    const burst = await Promise.all(
      Array.from({ length: 10 }, () => t.http().get('/api/v1/leaderboard/users')),
    );
    expect(burst.every((r) => r.status === 200 && r.body.items[0].xp === 10)).toBe(true);
    expect(spy).toHaveBeenCalledTimes(1);
    spy.mockRestore();
    await t.prisma.user.update({ where: { id: a.user.id }, data: { xp: 99 } });
    expect((await t.http().get('/api/v1/leaderboard/users')).body.items[0].xp).toBe(10);
    await new Promise((r) => setTimeout(r, 3100));
    expect((await t.http().get('/api/v1/leaderboard/users')).body.items[0].xp).toBe(99);
  });

  it('GET /leaderboard/users: XP order, shared ranks on ties, admins and banned hidden, global ranks in searches', async () => {
    const mk = async (name: string, xp: number, role?: 'ADMIN') => {
      const a = await actor(t, name, role ? { role } : {});
      await t.prisma.user.update({ where: { id: a.user.id }, data: { xp } });
      return a;
    };
    await mk('anna', 300);
    await mk('bert', 300);
    const carl = await mk('carl', 100);
    await mk('root', 9999, 'ADMIN');
    const evil = await mk('evil', 5000);
    await t.prisma.user.update({ where: { id: evil.user.id }, data: { bannedAt: new Date() } });
    await t.prisma.userAchievement.create({
      data: {
        userId: carl.user.id,
        achievementId: (await t.prisma.achievement.findFirstOrThrow()).id,
      },
    });

    const res = await t.http().get('/api/v1/leaderboard/users').expect(200);
    expect(res.body.total).toBe(3);
    expect(
      res.body.items.map((r: { rank: number; user: { username: string } }) => [
        r.rank,
        r.user.username,
      ]),
    ).toEqual([
      [1, 'anna'],
      [1, 'bert'],
      [3, 'carl'],
    ]);
    expect(res.body.items[2]).toMatchObject({
      xp: 100,
      level: 2,
      achievementsCount: 1,
      team: null,
    });

    const search = await t.http().get('/api/v1/leaderboard/users?q=CAR').expect(200);
    expect(search.body.items).toEqual([expect.objectContaining({ rank: 3 })]);
    const paged = await t.http().get('/api/v1/leaderboard/users?page=2&pageSize=2').expect(200);
    expect(paged.body.items.map((r: { rank: number }) => r.rank)).toEqual([3]);
    await t.http().get('/api/v1/leaderboard/users?pageSize=0').expect(400);
  });
});
