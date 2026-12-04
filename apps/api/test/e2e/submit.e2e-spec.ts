import { FIRST_BLOOD_XP, solveXp } from '@flaghub/shared';
import { FlagService } from '../../src/challenges/flag.service';
import { createTestApp, type TestApp } from '../helpers/app';
import { category, seedChallenge } from '../helpers/challenges';
import { actor, teamActor } from '../helpers/users';

describe('Flag submission (e2e)', () => {
  let t: TestApp;

  beforeAll(async () => {
    t = await createTestApp();
  });
  beforeEach(() => t.reset());
  afterAll(() => t.close());

  const submit = (auth: Record<string, string>, id: string, flag: string) =>
    t.http().post(`/api/v1/challenges/${id}/submit`).set(auth).send({ flag });

  it('wrong then correct: every attempt is stored as an HMAC, the solve awards points, XP and first blood', async () => {
    const a = await teamActor(t, 'alice');
    const ch = await seedChallenge(t);
    expect((await submit(a.auth, ch.id, 'FLAG{nope}').expect(200)).body).toEqual({
      correct: false,
      alreadySolved: false,
    });
    const ok = await submit(a.auth, ch.id, ' FLAG{test} ').expect(200);
    expect(ok.body).toEqual({
      correct: true,
      alreadySolved: false,
      points: 499,
      firstBlood: true,
      flagName: 'flag',
      flagLabel: 'Flag',
      // A single-flag challenge is completed by its only flag.
      challengeCompleted: true,
      completionFirstBlood: true,
    });
    const subs = await t.prisma.submission.findMany({ orderBy: { createdAt: 'asc' } });
    expect(subs.map((s) => s.correct)).toEqual([false, true]);
    expect(
      subs.every((s) => /^[0-9a-f]{64}$/.test(s.valueHash) && !s.valueHash.includes('FLAG')),
    ).toBe(true);
    const user = await t.prisma.user.findUniqueOrThrow({ where: { id: a.user.id } });
    expect(user.xp).toBe(solveXp(499) + FIRST_BLOOD_XP);
    expect(await t.prisma.xpEvent.count({ where: { userId: a.user.id } })).toBe(2);
    expect((await submit(a.auth, ch.id, 'FLAG{test}').expect(200)).body).toEqual({
      correct: true,
      alreadySolved: true,
      flagName: 'flag',
      flagLabel: 'Flag',
    });
    expect(await t.prisma.solve.count()).toBe(1);
  });

  it('many teams solving the same challenge at once: no 5xx, one first blood, consistent values', async () => {
    const ch = await seedChallenge(t);
    const teams = await Promise.all(
      Array.from({ length: 25 }, (_, i) => teamActor(t, `racer${i}`)),
    );
    const results = await Promise.all(
      teams.flatMap((a) => Array.from({ length: 4 }, () => submit(a.auth, ch.id, 'FLAG{test}'))),
    );
    expect(results.map((r) => r.status).filter((s) => s !== 200)).toEqual([]);
    expect(await t.prisma.solve.count({ where: { challengeId: ch.id } })).toBe(25);
    expect(await t.prisma.solve.count({ where: { challengeId: ch.id, firstBlood: true } })).toBe(1);
    expect(results.filter((r) => r.body.firstBlood === true)).toHaveLength(1);
    // Every team got points once.
    const counted = results.filter((r) => r.body.alreadySolved === false);
    expect(counted).toHaveLength(25);
  });

  it('20 parallel correct submissions from one team → exactly 1 solve, 1 XP award', async () => {
    const a = await teamActor(t, 'alice');
    const ch = await seedChallenge(t);
    const results = await Promise.all(
      Array.from({ length: 20 }, () => submit(a.auth, ch.id, 'FLAG{test}')),
    );
    expect(results.every((r) => r.status === 200 && r.body.correct === true)).toBe(true);
    expect(results.filter((r) => r.body.alreadySolved === false)).toHaveLength(1);
    expect(await t.prisma.solve.count({ where: { challengeId: ch.id } })).toBe(1);
    expect(await t.prisma.xpEvent.count({ where: { reason: 'SOLVE' } })).toBe(1);
  });

  it('first blood goes to exactly one team when two teams race', async () => {
    const [a, b] = await Promise.all([teamActor(t, 'alice'), teamActor(t, 'bob')]);
    const ch = await seedChallenge(t);
    const [ra, rb] = await Promise.all([
      submit(a.auth, ch.id, 'FLAG{test}'),
      submit(b.auth, ch.id, 'FLAG{test}'),
    ]);
    expect([ra.body.firstBlood, rb.body.firstBlood].filter(Boolean)).toHaveLength(1);
    expect(await t.prisma.solve.count({ where: { firstBlood: true } })).toBe(1);
  });

  it('teammates share the solve and get notified', async () => {
    const a = await teamActor(t, 'alice');
    const b = await actor(t, 'bob');
    await t
      .http()
      .post('/api/v1/teams/join')
      .set(b.auth)
      .send({ inviteCode: a.inviteCode })
      .expect(200);
    const ch = await seedChallenge(t);
    await submit(b.auth, ch.id, 'FLAG{test}').expect(200);
    expect((await submit(a.auth, ch.id, 'FLAG{test}')).body.alreadySolved).toBe(true);
    expect(await t.prisma.notification.count({ where: { userId: a.user.id, type: 'SOLVE' } })).toBe(
      1,
    );
  });

  it('REGEX flags are matched with RE2', async () => {
    const a = await teamActor(t, 'alice');
    const ch = await seedChallenge(t, { flagType: 'REGEX', flagRegex: '^FLAG\\{[0-9]{3}\\}$' });
    expect((await submit(a.auth, ch.id, 'FLAG{12}')).body.correct).toBe(false);
    expect((await submit(a.auth, ch.id, 'FLAG{123}')).body.correct).toBe(true);
  });

  describe('DYNAMIC flags & flag sharing', () => {
    it("accepts the team's own flag; a foreign team's flag is 'incorrect' and raises an alert", async () => {
      const [a, b] = await Promise.all([teamActor(t, 'alice'), teamActor(t, 'bob')]);
      const ch = await seedChallenge(t, {
        flagType: 'DYNAMIC',
        instanceType: 'HTTP',
        imageName: 'flaghub/chal-x:latest',
        internalPort: 80,
      });
      // alice's team had an instance, so its flag is a known candidate
      await t.prisma.instance.create({
        data: {
          challengeId: ch.id,
          teamId: a.teamId,
          startedById: a.user.id,
          status: 'STOPPED',
          expiresAt: new Date(),
        },
      });
      const flags = t.app.get(FlagService);
      const aliceFlag = flags.dynamicFlag(ch, 'flag', a.teamId);
      const shared = await submit(b.auth, ch.id, aliceFlag).expect(200);
      expect(shared.body).toEqual({ correct: false, alreadySolved: false });
      const alerts = await t.prisma.flagShareAlert.findMany();
      expect(alerts).toEqual([
        expect.objectContaining({
          ownerTeamId: a.teamId,
          submitterTeamId: b.teamId,
          challengeId: ch.id,
        }),
      ]);
      expect((await submit(a.auth, ch.id, aliceFlag)).body.correct).toBe(true);
      expect(
        (await submit(b.auth, ch.id, flags.dynamicFlag(ch, 'flag', b.teamId))).body.correct,
      ).toBe(true);
    });

    it('random wrong flags do not raise alerts', async () => {
      const a = await teamActor(t, 'alice');
      const ch = await seedChallenge(t, {
        flagType: 'DYNAMIC',
        instanceType: 'HTTP',
        imageName: 'flaghub/chal-x:latest',
        internalPort: 80,
      });
      await submit(a.auth, ch.id, 'FLAG{nope}').expect(200);
      expect(await t.prisma.flagShareAlert.count()).toBe(0);
    });
  });

  describe('preconditions', () => {
    it('requires a team, a published challenge and is refused to the challenge author', async () => {
      const loner = await actor(t, 'loner');
      const ch = await seedChallenge(t);
      await submit(loner.auth, ch.id, 'FLAG{test}').expect(403);
      const a = await teamActor(t, 'alice');
      const draft = await seedChallenge(t, { state: 'DRAFT' });
      await submit(a.auth, draft.id, 'FLAG{test}').expect(404);
      const own = await seedChallenge(t, { authorId: a.user.id });
      await submit(a.auth, own.id, 'FLAG{test}').expect(403);
      await submit(a.auth, '00000000-0000-4000-8000-000000000000', 'x').expect(404);
      await submit(a.auth, ch.id, '').expect(400);
      await submit(a.auth, ch.id, 'x'.repeat(257)).expect(400);
      await t.http().post(`/api/v1/challenges/${ch.id}/submit`).send({ flag: 'x' }).expect(401);
    });

    it('enforces the CTF window with CTF_NOT_RUNNING', async () => {
      const a = await teamActor(t, 'alice');
      const ch = await seedChallenge(t);
      await t.prisma.ctfConfig.create({
        data: { name: 'CTF', startsAt: new Date(Date.now() + 3600_000) },
      });
      const early = await submit(a.auth, ch.id, 'FLAG{test}').expect(403);
      expect(early.body).toMatchObject({
        code: 'CTF_NOT_RUNNING',
        details: { phase: 'NOT_STARTED' },
      });
      await t.prisma.ctfConfig.update({
        where: { id: 1 },
        data: {
          startsAt: new Date(Date.now() - 7200_000),
          endsAt: new Date(Date.now() - 3600_000),
        },
      });
      expect((await submit(a.auth, ch.id, 'FLAG{test}').expect(403)).body.details.phase).toBe(
        'ENDED',
      );
      expect(await t.prisma.submission.count()).toBe(0);
    });

    it('admins can test flags (even outside the window) but never score', async () => {
      const root = await actor(t, 'root', { role: 'ADMIN' });
      const ch = await seedChallenge(t);
      await t.prisma.ctfConfig.create({
        data: { name: 'CTF', endsAt: new Date(Date.now() - 1000) },
      });
      expect((await submit(root.auth, ch.id, 'FLAG{test}').expect(200)).body).toEqual({
        correct: true,
        alreadySolved: false,
        flagName: 'flag',
        flagLabel: 'Flag',
      });
      expect(await t.prisma.solve.count()).toBe(0);
      expect(await t.prisma.submission.count()).toBe(0);
    });
  });

  it('rate limit key: submissions are limited per team per challenge (config check)', async () => {
    const { LIMITS } = await import('../../src/rate-limit/rate-limit.decorator');
    expect(LIMITS.submit).toMatchObject({ limit: 10, windowSec: 60, by: 'team', param: 'id' });
    await category(t);
  });
});
