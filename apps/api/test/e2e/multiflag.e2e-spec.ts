import { ACHIEVEMENTS, CHALLENGE, type DeploySpec } from '@flaghub/shared';
import { FlagService } from '../../src/challenges/flag.service';
import { createTestApp, type TestApp } from '../helpers/app';
import { category, challengePayload, seedChallenge } from '../helpers/challenges';
import { actor, type Actor, teamActor } from '../helpers/users';

type TeamActor = Awaited<ReturnType<typeof teamActor>>;

const MACHINE: DeploySpec = {
  kind: 'single',
  security: 'machine',
  hosts: [
    {
      name: 'lighthouse',
      image: 'flaghub/chal-machine-test',
      expose: [
        { port: 80, protocol: 'http' },
        { port: 22, protocol: 'ssh', user: 'keeper' },
      ],
    },
  ],
};
const USER_ROOT = [
  {
    name: 'user',
    label: 'User own',
    type: 'DYNAMIC' as const,
    envVar: 'FLAG_USER',
    initialValue: 200,
    minimumValue: 50,
  },
  {
    name: 'root',
    label: 'Root own',
    type: 'DYNAMIC' as const,
    envVar: 'FLAG_ROOT',
    initialValue: 400,
    minimumValue: 100,
  },
];

describe('Multi-flag challenges (e2e)', () => {
  let t: TestApp;
  let flags: FlagService;

  beforeAll(async () => {
    t = await createTestApp();
    flags = t.app.get(FlagService);
  });
  beforeEach(() => t.reset());
  afterAll(() => t.close());

  const submit = (a: { auth: Record<string, string> }, id: string, flag: string) =>
    t.http().post(`/api/v1/challenges/${id}/submit`).set(a.auth).send({ flag });
  const machine = () => seedChallenge(t, { flags: USER_ROOT, deploy: MACHINE });
  const flagOf = (
    ch: { id: string; slug: string; flagPrefix: string },
    name: string,
    a: TeamActor,
  ) => flags.dynamicFlag(ch, name, a.teamId);

  describe('submission', () => {
    it('scores each flag on its own, completes the challenge with the last one, per-flag and completion first blood', async () => {
      const alice = await teamActor(t, 'alice');
      const bob = await teamActor(t, 'bob');
      const ch = await machine();

      const u = await submit(alice, ch.id, flagOf(ch, 'user', alice)).expect(200);
      expect(u.body).toEqual({
        correct: true,
        alreadySolved: false,
        flagName: 'user',
        flagLabel: 'User own',
        points: 200,
        firstBlood: true,
        challengeCompleted: false,
        completionFirstBlood: false,
      });
      // The same flag again: already solved, named.
      expect((await submit(alice, ch.id, flagOf(ch, 'user', alice))).body).toEqual({
        correct: true,
        alreadySolved: true,
        flagName: 'user',
        flagLabel: 'User own',
      });
      // Bob captures root first: per-flag first blood, no completion yet.
      const br = await submit(bob, ch.id, flagOf(ch, 'root', bob)).expect(200);
      expect(br.body).toMatchObject({
        flagName: 'root',
        firstBlood: true,
        challengeCompleted: false,
      });
      // Alice's root completes the challenge first: completion first blood.
      const ar = await submit(alice, ch.id, flagOf(ch, 'root', alice)).expect(200);
      expect(ar.body).toMatchObject({
        flagName: 'root',
        firstBlood: false,
        challengeCompleted: true,
        completionFirstBlood: true,
      });
      const bu = await submit(bob, ch.id, flagOf(ch, 'user', bob)).expect(200);
      expect(bu.body).toMatchObject({ challengeCompleted: true, completionFirstBlood: false });

      const completions = await t.prisma.challengeCompletion.findMany({
        orderBy: { completedAt: 'asc' },
      });
      expect(completions.map((c) => [c.teamId, c.firstBlood])).toEqual([
        [alice.teamId, true],
        [bob.teamId, false],
      ]);
      // A team never validates another team's dynamic flag (and it is not even a flag of it).
      expect((await submit(alice, ch.id, flagOf(ch, 'user', bob))).body.correct).toBe(false);
    });

    it('player views: per-flag progress, Σ value, completions, endpoints-free deploy summary', async () => {
      const alice = await teamActor(t, 'alice');
      const bob = await teamActor(t, 'bob');
      const ch = await machine();
      await submit(alice, ch.id, flagOf(ch, 'user', alice)).expect(200);

      const card = (await t.http().get('/api/v1/challenges').set(alice.auth).expect(200)).body.find(
        (c: { id: string }) => c.id === ch.id,
      );
      expect(card).toMatchObject({
        deployKind: 'SINGLE',
        security: 'MACHINE',
        instanceType: 'HTTP',
        // user decayed to 200 → 200 (1 solve: ceil(-150/400 + 200) = 200), root untouched 400
        value: 600,
        solves: 0,
        solvedByMyTeam: false,
        completedByMyTeam: false,
        flags: [
          { name: 'user', label: 'User own', solves: 1, solvedByMyTeam: true },
          { name: 'root', label: 'Root own', solves: 0, solvedByMyTeam: false },
        ],
      });

      const detail = (await t.http().get(`/api/v1/challenges/${ch.id}`).set(bob.auth).expect(200))
        .body;
      expect(detail).toMatchObject({
        flagFormat: 'FLAG{...}',
        deploy: {
          kind: 'SINGLE',
          security: 'MACHINE',
          attackbox: false,
          hosts: [{ name: 'lighthouse', entry: true, exposed: true }],
        },
        instance: null,
        flags: [{ solvedByMyTeam: false }, { solvedByMyTeam: false }],
      });
      expect(JSON.stringify(detail)).not.toContain('flaghub/chal');

      const solves = (
        await t.http().get(`/api/v1/challenges/${ch.id}/solves`).set(bob.auth).expect(200)
      ).body;
      expect(solves).toEqual([
        expect.objectContaining({ flagName: 'user', flagLabel: 'User own', firstBlood: true }),
      ]);

      await submit(alice, ch.id, flagOf(ch, 'root', alice)).expect(200);
      const done = (
        await t.http().get('/api/v1/challenges?status=solved').set(alice.auth).expect(200)
      ).body;
      expect(done.map((c: { id: string }) => c.id)).toEqual([ch.id]);
      expect(done[0]).toMatchObject({ solves: 1, completedByMyTeam: true, solvedByMyTeam: true });
    });

    it('scoreboard sums captured flags; partial progress counts', async () => {
      const alice = await teamActor(t, 'alice');
      const bob = await teamActor(t, 'bob');
      const ch = await machine();
      await submit(alice, ch.id, flagOf(ch, 'user', alice)).expect(200);
      await submit(bob, ch.id, flagOf(ch, 'root', bob)).expect(200);
      await submit(bob, ch.id, flagOf(ch, 'user', bob)).expect(200);
      const board = (await t.http().get('/api/v1/scoreboard').expect(200)).body;
      const row = (teamId: string) =>
        board.find((r: { team: { id: string } }) => r.team.id === teamId);
      // user: 2 solves → ceil(-150/400·4 + 200) = 199 ; root: 1 solve → 400
      expect(row(bob.teamId)).toMatchObject({ rank: 1, score: 599, solves: 2 });
      expect(row(alice.teamId)).toMatchObject({ rank: 2, score: 199, solves: 1 });
    });

    it('20 parallel submissions of the same root flag yield exactly one solve and one completion', async () => {
      const alice = await teamActor(t, 'alice');
      const members = [alice];
      for (let i = 0; i < 3; i++) {
        const m = await actor(t, `member${i}`);
        await t.prisma.teamMember.create({ data: { teamId: alice.teamId, userId: m.user.id } });
        members.push({ ...m, teamId: alice.teamId } as TeamActor);
      }
      const ch = await machine();
      await submit(alice, ch.id, flagOf(ch, 'user', alice)).expect(200);
      const root = flagOf(ch, 'root', alice);
      const results = await Promise.all(
        Array.from({ length: 20 }, (_, i) => submit(members[i % members.length]!, ch.id, root)),
      );
      expect(results.every((r) => r.status === 200 && r.body.correct)).toBe(true);
      expect(results.filter((r) => !r.body.alreadySolved)).toHaveLength(1);
      expect(results.filter((r) => r.body.challengeCompleted)).toHaveLength(1);
      expect(await t.prisma.solve.count({ where: { challengeId: ch.id } })).toBe(2);
      expect(await t.prisma.challengeCompletion.count({ where: { challengeId: ch.id } })).toBe(1);
      expect(
        await t.prisma.submission.count({ where: { challengeId: ch.id, correct: true } }),
      ).toBe(21);
    });

    it('parallel submissions of the last two flags by one team still record the completion once', async () => {
      const alice = await teamActor(t, 'alice');
      const ch = await machine();
      const [u, r] = await Promise.all([
        submit(alice, ch.id, flagOf(ch, 'user', alice)),
        submit(alice, ch.id, flagOf(ch, 'root', alice)),
      ]);
      expect([u.body.challengeCompleted, r.body.challengeCompleted].filter(Boolean)).toHaveLength(
        1,
      );
      expect(await t.prisma.challengeCompletion.count({ where: { challengeId: ch.id } })).toBe(1);
    });

    it("flag sharing is detected per dynamic flag (another team's root flag)", async () => {
      const alice = await teamActor(t, 'alice');
      const bob = await teamActor(t, 'bob');
      const ch = await machine();
      await t.prisma.instance.create({
        data: {
          challengeId: ch.id,
          teamId: alice.teamId,
          startedById: alice.user.id,
          status: 'STOPPED',
          expiresAt: new Date(),
        },
      });
      expect((await submit(bob, ch.id, flagOf(ch, 'root', alice))).body).toEqual({
        correct: false,
        alreadySolved: false,
      });
      const alert = await t.prisma.flagShareAlert.findFirstOrThrow();
      const root = ch.flags.find((f) => f.name === 'root')!;
      expect(alert).toMatchObject({
        ownerTeamId: alice.teamId,
        submitterTeamId: bob.teamId,
        challengeFlagId: root.id,
      });
    });

    it('achievements: USER_OWN, ROOT_OWN and FULL_PWN on a machine', async () => {
      await t.prisma.achievement.createMany({ data: [...ACHIEVEMENTS] });
      const alice = await teamActor(t, 'alice');
      const ch = await machine();
      await submit(alice, ch.id, flagOf(ch, 'user', alice)).expect(200);
      await submit(alice, ch.id, flagOf(ch, 'root', alice)).expect(200);
      const codes = (
        await t.prisma.userAchievement.findMany({
          where: { userId: alice.user.id },
          include: { achievement: true },
        })
      ).map((u) => u.achievement.code);
      expect(codes).toEqual(
        expect.arrayContaining(['FIRST_SOLVE', 'USER_OWN', 'ROOT_OWN', 'FULL_PWN']),
      );
      expect(codes).not.toContain('PIVOT');
      // FIRST_SOLVE counts distinct challenges: two flags are still one solved challenge.
      expect(codes).not.toContain('FIVE_SOLVES');
    });
  });

  describe('authoring flags', () => {
    let author: Actor;
    let catId: string;
    beforeEach(async () => {
      author = await actor(t, 'author', { role: 'AUTHOR' });
      catId = (await category(t)).id;
    });
    const create = () =>
      t
        .http()
        .post('/api/v1/author/challenges')
        .set(author.auth)
        .send(challengePayload(catId))
        .expect(201);
    const flagsUrl = (id: string) => `/api/v1/author/challenges/${id}/flags`;

    it('adds, edits and deletes flags; static values stay write-only; rules are enforced', async () => {
      const ch = (await create()).body;
      expect(ch.flags).toEqual([
        expect.objectContaining({ name: 'flag', type: 'STATIC', valueSet: true, solves: 0 }),
      ]);
      const add = await t
        .http()
        .post(flagsUrl(ch.id))
        .set(author.auth)
        .send({
          name: 'bonus',
          type: 'STATIC',
          value: 'FLAG{b0nus}',
          initialValue: 100,
          scoringType: 'STATIC',
        })
        .expect(201);
      expect(add.body).toMatchObject({
        name: 'bonus',
        label: 'Bonus',
        valueSet: true,
        minimumValue: 100,
      });
      expect(JSON.stringify(add.body)).not.toContain('b0nus');

      // Duplicate name → 409; a DYNAMIC flag needs a deployment → 400; bad regex → 400.
      await t
        .http()
        .post(flagsUrl(ch.id))
        .set(author.auth)
        .send({ name: 'bonus', type: 'STATIC', value: 'x' })
        .expect(409);
      const dyn = await t
        .http()
        .post(flagsUrl(ch.id))
        .set(author.auth)
        .send({ name: 'root', type: 'DYNAMIC', envVar: 'FLAG_ROOT' })
        .expect(400);
      expect(JSON.stringify(dyn.body)).toContain('DYNAMIC flags need a deployment');
      await t
        .http()
        .post(flagsUrl(ch.id))
        .set(author.auth)
        .send({ name: 're', type: 'REGEX', regex: '(a)\\1' })
        .expect(400);
      await t
        .http()
        .post(flagsUrl(ch.id))
        .set(author.auth)
        .send({ name: 'Bad', type: 'STATIC', value: 'x' })
        .expect(400);

      const patched = await t
        .http()
        .patch(`${flagsUrl(ch.id)}/${add.body.id}`)
        .set(author.auth)
        .send({ label: 'Bonus round', type: 'REGEX', regex: '^FLAG\\{b.+\\}$' })
        .expect(200);
      expect(patched.body).toMatchObject({ label: 'Bonus round', type: 'REGEX', valueSet: true });
      // Switching back to STATIC without a value: the merged flag would have no hash.
      await t
        .http()
        .patch(`${flagsUrl(ch.id)}/${add.body.id}`)
        .set(author.auth)
        .send({ type: 'STATIC' })
        .expect(400);
      await t
        .http()
        .patch(`${flagsUrl(ch.id)}/${add.body.id}`)
        .set(author.auth)
        .send({})
        .expect(400);

      // The v1 fields describe a single flag only.
      await t
        .http()
        .patch(`/api/v1/author/challenges/${ch.id}`)
        .set(author.auth)
        .send({ initialValue: 300 })
        .expect(400);
      // Title edits still work.
      await t
        .http()
        .patch(`/api/v1/author/challenges/${ch.id}`)
        .set(author.auth)
        .send({ title: 'Renamed' })
        .expect(200);

      await t
        .http()
        .delete(`${flagsUrl(ch.id)}/${add.body.id}`)
        .set(author.auth)
        .expect(204);
      const last = (await t.http().get(`/api/v1/author/challenges/${ch.id}`).set(author.auth)).body
        .flags[0];
      await t
        .http()
        .delete(`${flagsUrl(ch.id)}/${last.id}`)
        .set(author.auth)
        .expect(409);
      expect(
        await t.prisma.auditLog.count({ where: { action: { startsWith: 'CHALLENGE_FLAG_' } } }),
      ).toBe(3);
    });

    it(`limits a challenge to ${CHALLENGE.maxFlags} flags and protects flags with solves`, async () => {
      const ch = (await create()).body;
      for (let i = 1; i < CHALLENGE.maxFlags; i++)
        await t
          .http()
          .post(flagsUrl(ch.id))
          .set(author.auth)
          .send({ name: `f${i}`, type: 'STATIC', value: `v${i}` })
          .expect(201);
      await t
        .http()
        .post(flagsUrl(ch.id))
        .set(author.auth)
        .send({ name: 'extra', type: 'STATIC', value: 'x' })
        .expect(400);

      const solved = await seedChallenge(t, {
        flags: [
          { name: 'a', type: 'STATIC', value: 'FLAG{a}' },
          { name: 'b', type: 'STATIC', value: 'FLAG{b}' },
        ],
      });
      const alice = await teamActor(t, 'alice');
      await submit(alice, solved.id, 'FLAG{a}').expect(200);
      const admin = await actor(t, 'root', { role: 'ADMIN' });
      await t
        .http()
        .delete(`${flagsUrl(solved.id)}/${solved.flags[0]!.id}`)
        .set(admin.auth)
        .expect(409);
      // Renaming a flag of a published challenge would change its dynamic values.
      await t
        .http()
        .patch(`${flagsUrl(solved.id)}/${solved.flags[1]!.id}`)
        .set(admin.auth)
        .send({ name: 'bb' })
        .expect(400);
      await t
        .http()
        .delete(`${flagsUrl(solved.id)}/${solved.flags[1]!.id}`)
        .set(admin.auth)
        .expect(204);
    });

    it('other authors get 404 and players 403 on the flag routes', async () => {
      const ch = (await create()).body;
      const other = await actor(t, 'other', { role: 'AUTHOR' });
      const player = await actor(t, 'player');
      const body = { name: 'x', type: 'STATIC', value: 'y' };
      await t.http().post(flagsUrl(ch.id)).set(other.auth).send(body).expect(404);
      await t.http().post(flagsUrl(ch.id)).set(player.auth).send(body).expect(403);
      await t.http().post(flagsUrl(ch.id)).send(body).expect(401);
    });
  });
});
