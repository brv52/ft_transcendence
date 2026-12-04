import { createTestApp, type TestApp } from '../helpers/app';
import { category, challengePayload, seedChallenge } from '../helpers/challenges';
import { actor, type Actor, teamActor } from '../helpers/users';

describe('Challenges (e2e)', () => {
  let t: TestApp;
  let root: Actor;
  let author: Actor;
  let catId: string;

  beforeAll(async () => {
    t = await createTestApp();
  });
  beforeEach(async () => {
    await t.reset();
    root = await actor(t, 'root', { role: 'ADMIN' });
    author = await actor(t, 'author', { role: 'AUTHOR' });
    catId = (await category(t)).id;
  });
  afterAll(() => t.close());

  const create = (a: Actor, over: Record<string, unknown> = {}) =>
    t.http().post('/api/v1/author/challenges').set(a.auth).send(challengePayload(catId, over));
  const setState = (id: string, state: string, a: Actor = root) =>
    t.http().post(`/api/v1/admin/challenges/${id}/state`).set(a.auth).send({ state });

  describe('authoring', () => {
    it('creates a DRAFT owned by the author; the static flag is stored hashed and shown only as "set"', async () => {
      const res = await create(author).expect(201);
      expect(res.body).toMatchObject({
        state: 'DRAFT',
        author: { username: 'author' },
        flagType: 'STATIC',
        flagSet: true,
      });
      expect(JSON.stringify(res.body)).not.toContain('s3cret');
      const row = await t.prisma.challengeFlag.findFirstOrThrow({
        where: { challengeId: res.body.id },
      });
      expect(row).toMatchObject({ name: 'flag', type: 'STATIC' });
      expect(row.hash).toMatch(/^[0-9a-f]{64}$/);
      expect(await t.prisma.auditLog.count({ where: { action: 'CHALLENGE_CREATE' } })).toBe(1);
    });

    it('players cannot author; guests get 401', async () => {
      const p = await actor(t, 'player');
      await create(p).expect(403);
      await t.http().get('/api/v1/author/challenges').expect(401);
    });

    it('validates config: unknown category, duplicate slug, RE2-incompatible regex, dynamic without instance', async () => {
      await create(author, { categoryId: '00000000-0000-4000-8000-000000000000' }).expect(400);
      await create(author, { slug: 'dup-slug' }).expect(201);
      await create(author, { slug: 'dup-slug' }).expect(409);
      const re = await create(author, {
        flagType: 'REGEX',
        flag: undefined,
        flagRegex: '(a)\\1',
      }).expect(400);
      expect(re.body.details[0].path).toEqual(['flagRegex']);
      await create(author, { flagType: 'DYNAMIC', flag: undefined }).expect(400);
      await create(author, { flagType: 'STATIC', flag: undefined }).expect(400);
      await create(author, { minimumValue: 600 }).expect(400);
      await create(author, {
        flagType: 'DYNAMIC',
        flag: undefined,
        instanceType: 'HTTP',
        imageName: 'flaghub/chal-web:latest',
        internalPort: 5000,
      }).expect(201);
    });

    it('authors only see and edit their own challenges (others → 404); admins see all', async () => {
      const other = await actor(t, 'author2', { role: 'AUTHOR' });
      const mine = (await create(author).expect(201)).body;
      await create(other).expect(201);
      expect(
        (await t.http().get('/api/v1/author/challenges').set(author.auth).expect(200)).body,
      ).toHaveLength(1);
      expect(
        (await t.http().get('/api/v1/author/challenges').set(root.auth).expect(200)).body,
      ).toHaveLength(2);
      await t.http().get(`/api/v1/author/challenges/${mine.id}`).set(other.auth).expect(404);
      await t
        .http()
        .patch(`/api/v1/author/challenges/${mine.id}`)
        .set(other.auth)
        .send({ title: 'Hijacked' })
        .expect(404);
      await t.http().get(`/api/v1/author/challenges/${mine.id}`).set(root.auth).expect(200);
    });

    it('PATCH validates the merged state and switches flag types cleanly', async () => {
      const ch = (await create(author).expect(201)).body;
      const url = `/api/v1/author/challenges/${ch.id}`;
      // switching to REGEX without a regex fails; with one succeeds and drops the static hash
      await t.http().patch(url).set(author.auth).send({ flagType: 'REGEX' }).expect(400);
      const re = await t
        .http()
        .patch(url)
        .set(author.auth)
        .send({ flagType: 'REGEX', flagRegex: '^FLAG\\{.+\\}$' })
        .expect(200);
      expect(re.body).toMatchObject({ flagType: 'REGEX', flagRegex: '^FLAG\\{.+\\}$' });
      expect(
        (await t.prisma.challengeFlag.findFirstOrThrow({ where: { challengeId: ch.id } })).hash,
      ).toBeNull();
      // a regex-only patch is still RE2-validated
      await t.http().patch(url).set(author.auth).send({ flagRegex: '(?=x)' }).expect(400);
      // back to STATIC requires a new flag
      await t.http().patch(url).set(author.auth).send({ flagType: 'STATIC' }).expect(400);
      await t
        .http()
        .patch(url)
        .set(author.auth)
        .send({ flagType: 'STATIC', flag: 'FLAG{new}' })
        .expect(200);
      await t
        .http()
        .patch(url)
        .set(author.auth)
        .send({ flag: 'FLAG{x}', flagType: 'REGEX', flagRegex: 'a' })
        .expect(400);
      await t.http().patch(url).set(author.auth).send({ minimumValue: 999 }).expect(400);
      await t.http().patch(url).set(author.auth).send({ unknown: 1 }).expect(400);
    });

    it('review workflow: DRAFT → REVIEW (admins notified) → PUBLISHED; authors lose edit rights after publish', async () => {
      const ch = (await create(author).expect(201)).body;
      await setState(ch.id, 'PUBLISHED', author).expect(403);
      const review = await t
        .http()
        .post(`/api/v1/author/challenges/${ch.id}/submit-review`)
        .set(author.auth)
        .expect(200);
      expect(review.body.state).toBe('REVIEW');
      expect(
        await t.prisma.notification.count({
          where: { userId: root.user.id, type: 'CHALLENGE_REVIEW' },
        }),
      ).toBe(1);
      await t
        .http()
        .post(`/api/v1/author/challenges/${ch.id}/submit-review`)
        .set(author.auth)
        .expect(409);
      // still editable in REVIEW
      await t
        .http()
        .patch(`/api/v1/author/challenges/${ch.id}`)
        .set(author.auth)
        .send({ title: 'Better title' })
        .expect(200);
      const pub = await setState(ch.id, 'PUBLISHED').expect(200);
      expect(pub.body).toMatchObject({ state: 'PUBLISHED', publishedAt: expect.any(String) });
      expect(
        await t.prisma.notification.count({
          where: { userId: author.user.id, type: 'CHALLENGE_REVIEW' },
        }),
      ).toBe(1);
      await t
        .http()
        .patch(`/api/v1/author/challenges/${ch.id}`)
        .set(author.auth)
        .send({ title: 'Sneaky' })
        .expect(403);
      await t.http().delete(`/api/v1/author/challenges/${ch.id}`).set(author.auth).expect(403);
      // admins can still edit, but not the slug of a published challenge
      await t
        .http()
        .patch(`/api/v1/author/challenges/${ch.id}`)
        .set(root.auth)
        .send({ title: 'Admin fix' })
        .expect(200);
      await t
        .http()
        .patch(`/api/v1/author/challenges/${ch.id}`)
        .set(root.auth)
        .send({ slug: 'renamed-slug' })
        .expect(400);
    });

    it('admin state machine rejects invalid transitions and is idempotent', async () => {
      const ch = (await create(author).expect(201)).body;
      await setState(ch.id, 'ARCHIVED').expect(200);
      await setState(ch.id, 'ARCHIVED').expect(200);
      await setState(ch.id, 'REVIEW').expect(400); // not an admin target state
      await setState(ch.id, 'PUBLISHED').expect(200);
      await setState('00000000-0000-4000-8000-000000000000', 'PUBLISHED').expect(404);
      const logs = await t.prisma.auditLog.findMany({ where: { action: 'CHALLENGE_STATE' } });
      expect(logs.map((l) => (l.meta as { to: string }).to)).toEqual(['ARCHIVED', 'PUBLISHED']);
    });

    it('authors delete their own DRAFT; admins delete any challenge', async () => {
      const a = (await create(author).expect(201)).body;
      await t.http().delete(`/api/v1/author/challenges/${a.id}`).set(author.auth).expect(204);
      const b = (await create(author).expect(201)).body;
      await setState(b.id, 'PUBLISHED');
      await t.http().delete(`/api/v1/author/challenges/${b.id}`).set(root.auth).expect(204);
      expect(await t.prisma.challenge.count()).toBe(0);
    });

    it('hints: authors manage hints of editable challenges', async () => {
      const ch = (await create(author).expect(201)).body;
      const h = await t
        .http()
        .post(`/api/v1/author/challenges/${ch.id}/hints`)
        .set(author.auth)
        .send({ content: 'Look closer', cost: 50 })
        .expect(201);
      expect(h.body).toMatchObject({ content: 'Look closer', cost: 50, order: 0 });
      await t
        .http()
        .patch(`/api/v1/author/hints/${h.body.id}`)
        .set(author.auth)
        .send({ cost: 25 })
        .expect(200);
      await t
        .http()
        .patch(`/api/v1/author/hints/${h.body.id}`)
        .set(author.auth)
        .send({})
        .expect(400);
      const other = await actor(t, 'author2', { role: 'AUTHOR' });
      await t
        .http()
        .patch(`/api/v1/author/hints/${h.body.id}`)
        .set(other.auth)
        .send({ cost: 0 })
        .expect(404);
      const full = await t
        .http()
        .get(`/api/v1/author/challenges/${ch.id}`)
        .set(author.auth)
        .expect(200);
      expect(full.body.hints).toEqual([expect.objectContaining({ cost: 25 })]);
      await t.http().delete(`/api/v1/author/hints/${h.body.id}`).set(author.auth).expect(204);
      await t.http().delete(`/api/v1/author/hints/${h.body.id}`).set(author.auth).expect(404);
    });
  });

  describe('player views', () => {
    it('guests see titles only; players see value, solves and team progress; drafts are hidden', async () => {
      const p = await teamActor(t, 'player');
      const pub = await seedChallenge(t, { title: 'Visible' });
      await seedChallenge(t, { title: 'Hidden', state: 'DRAFT' });
      const guest = await t.http().get('/api/v1/challenges').expect(200);
      expect(guest.body).toEqual([
        { id: pub.id, slug: pub.slug, title: 'Visible', category: 'web', difficulty: 'EASY' },
      ]);
      await t
        .http()
        .post(`/api/v1/challenges/${pub.id}/submit`)
        .set(p.auth)
        .send({ flag: 'FLAG{test}' })
        .expect(200);
      const list = await t.http().get('/api/v1/challenges').set(p.auth).expect(200);
      expect(list.body).toEqual([
        expect.objectContaining({
          title: 'Visible',
          value: 499,
          solves: 1,
          solvedByMyTeam: true,
          instanceType: 'NONE',
          hasFiles: false,
        }),
      ]);
      expect((await t.http().get('/api/v1/challenges?status=unsolved').set(p.auth)).body).toEqual(
        [],
      );
      expect(
        (await t.http().get('/api/v1/challenges?status=solved').set(p.auth)).body,
      ).toHaveLength(1);
      expect((await t.http().get('/api/v1/challenges?category=crypto').set(p.auth)).body).toEqual(
        [],
      );
      expect((await t.http().get('/api/v1/challenges?difficulty=HARD').set(p.auth)).body).toEqual(
        [],
      );
      await t.http().get('/api/v1/challenges?difficulty=IMPOSSIBLE').expect(400);
    });

    it('detail shows locked hints without content and never exposes flag config', async () => {
      const p = await teamActor(t, 'player');
      const ch = await seedChallenge(t);
      await t.prisma.hint.createMany({
        data: [
          { challengeId: ch.id, content: 'free hint', cost: 0, order: 0 },
          { challengeId: ch.id, content: 'paid hint', cost: 100, order: 1 },
        ],
      });
      const res = await t.http().get(`/api/v1/challenges/${ch.id}`).set(p.auth).expect(200);
      expect(res.body.hints).toEqual([
        { id: expect.any(String), order: 0, cost: 0, unlocked: false },
        { id: expect.any(String), order: 1, cost: 100, unlocked: false },
      ]);
      expect(JSON.stringify(res.body)).not.toMatch(/flagHash|flagRegex|paid hint/);
      expect(res.body).toMatchObject({ solvedByMyTeam: false, instance: null, value: 500 });
      await t.http().get(`/api/v1/challenges/${ch.id}`).expect(401);
      const draft = await seedChallenge(t, { state: 'DRAFT' });
      await t.http().get(`/api/v1/challenges/${draft.id}`).set(p.auth).expect(404);
    });

    it('unlocking a hint reveals it to the whole team, deducts its cost once, and is idempotent', async () => {
      const p = await teamActor(t, 'player');
      const ch = await seedChallenge(t);
      await t
        .http()
        .post(`/api/v1/challenges/${ch.id}/submit`)
        .set(p.auth)
        .send({ flag: 'FLAG{test}' })
        .expect(200);
      const hint = await t.prisma.hint.create({
        data: { challengeId: ch.id, content: 'paid hint', cost: 100 },
      });
      const first = await t.http().post(`/api/v1/hints/${hint.id}/unlock`).set(p.auth).expect(200);
      expect(first.body).toEqual({
        id: hint.id,
        content: 'paid hint',
        cost: 100,
        alreadyUnlocked: false,
      });
      expect(
        (await t.http().post(`/api/v1/hints/${hint.id}/unlock`).set(p.auth).expect(200)).body
          .alreadyUnlocked,
      ).toBe(true);
      const detail = await t.http().get(`/api/v1/challenges/${ch.id}`).set(p.auth).expect(200);
      expect(detail.body.hints[0]).toMatchObject({ unlocked: true, content: 'paid hint' });
      const board = await t.http().get('/api/v1/scoreboard').expect(200);
      expect(board.body[0]).toMatchObject({ score: 499 - 100, solves: 1 });
    });

    it('hint unlock requires a team, a published challenge and a running CTF', async () => {
      const loner = await actor(t, 'loner');
      const p = await teamActor(t, 'player');
      const ch = await seedChallenge(t);
      const hint = await t.prisma.hint.create({
        data: { challengeId: ch.id, content: 'h', cost: 10 },
      });
      await t.http().post(`/api/v1/hints/${hint.id}/unlock`).set(loner.auth).expect(403);
      await t.prisma.ctfConfig.create({
        data: { name: 'CTF', endsAt: new Date(Date.now() - 1000) },
      });
      await t.http().post(`/api/v1/hints/${hint.id}/unlock`).set(p.auth).expect(403);
      const draft = await seedChallenge(t, { state: 'DRAFT' });
      const dh = await t.prisma.hint.create({ data: { challengeId: draft.id, content: 'h' } });
      await t.http().post(`/api/v1/hints/${dh.id}/unlock`).set(p.auth).expect(404);
    });

    it('solvers list (freeze-aware for players)', async () => {
      const a = await teamActor(t, 'alice');
      const b = await teamActor(t, 'bob');
      const ch = await seedChallenge(t);
      await t
        .http()
        .post(`/api/v1/challenges/${ch.id}/submit`)
        .set(a.auth)
        .send({ flag: 'FLAG{test}' });
      await t.prisma.ctfConfig.create({ data: { name: 'CTF', freezeAt: new Date() } });
      await new Promise((r) => setTimeout(r, 20));
      await t
        .http()
        .post(`/api/v1/challenges/${ch.id}/submit`)
        .set(b.auth)
        .send({ flag: 'FLAG{test}' });
      const pub = await t.http().get(`/api/v1/challenges/${ch.id}/solves`).set(a.auth).expect(200);
      expect(pub.body).toEqual([
        expect.objectContaining({
          team: expect.objectContaining({ name: 'alice-team' }),
          firstBlood: true,
        }),
      ]);
      expect(
        (await t.http().get(`/api/v1/challenges/${ch.id}/solves`).set(root.auth)).body,
      ).toHaveLength(2);
    });
  });

  describe('scoreboard', () => {
    it('ranks teams retroactively, tie-breaks by last solve, freezes publicly, live for admins', async () => {
      const a = await teamActor(t, 'alice');
      const b = await teamActor(t, 'bob');
      await teamActor(t, 'carol');
      const c1 = await seedChallenge(t);
      const c2 = await seedChallenge(t, {
        scoringType: 'STATIC',
        initialValue: 100,
        minimumValue: 100,
      });
      const sub = (x: Actor, id: string) =>
        t
          .http()
          .post(`/api/v1/challenges/${id}/submit`)
          .set(x.auth)
          .send({ flag: 'FLAG{test}' })
          .expect(200);
      await sub(a, c1.id);
      await sub(b, c1.id);
      let board = (await t.http().get('/api/v1/scoreboard').expect(200)).body;
      // both hold c1's current (2-solve) value; alice solved first
      expect(
        board.map((r: { team: { name: string }; score: number; rank: number }) => [
          r.team.name,
          r.score,
          r.rank,
        ]),
      ).toEqual([
        ['alice-team', 496, 1],
        ['bob-team', 496, 2],
        ['carol-team', 0, 3],
      ]);
      await t.prisma.ctfConfig.create({ data: { name: 'CTF', freezeAt: new Date() } });
      await new Promise((r) => setTimeout(r, 20));
      await sub(b, c2.id);
      board = (await t.http().get('/api/v1/scoreboard').expect(200)).body;
      expect(board[0].team.name).toBe('alice-team'); // frozen view
      const live = (await t.http().get('/api/v1/scoreboard?live=1').set(root.auth).expect(200))
        .body;
      expect(live[0]).toMatchObject({ team: { name: 'bob-team' }, score: 596 });
      // ?live is ignored for non-admins
      expect((await t.http().get('/api/v1/scoreboard?live=1').set(a.auth)).body[0].team.name).toBe(
        'alice-team',
      );
      const graph = (
        await t.http().get('/api/v1/scoreboard/graph?top=2&live=1').set(root.auth).expect(200)
      ).body;
      expect(graph.map((g: { name: string }) => g.name)).toEqual(['bob-team', 'alice-team']);
      expect(graph[0].points.at(-1).score).toBe(596);
      await t.http().get('/api/v1/scoreboard/graph?top=0').expect(400);
    });

    it('is cached and invalidated on state changes', async () => {
      const a = await teamActor(t, 'alice');
      const ch = await seedChallenge(t);
      await t
        .http()
        .post(`/api/v1/challenges/${ch.id}/submit`)
        .set(a.auth)
        .send({ flag: 'FLAG{test}' });
      expect((await t.http().get('/api/v1/scoreboard')).body[0].score).toBe(499);
      const graph = async () =>
        (await t.http().get('/api/v1/scoreboard/graph?top=5').expect(200)).body as {
          name: string;
          points: { score: number }[];
        }[];
      expect((await graph())[0]!.points.at(-1)!.score).toBe(499);
      expect((await t.redis.keys('scoreboard:v:*')).sort()).toEqual([
        'scoreboard:v:graph:5:live',
        'scoreboard:v:live',
      ]);
      await setState(ch.id, 'DRAFT').expect(200);
      expect((await t.http().get('/api/v1/scoreboard')).body[0].score).toBe(0);
      expect(await graph()).toEqual([]);
    });

    it('a burst of graph requests after an invalidation loads the data once', async () => {
      const a = await teamActor(t, 'alice');
      const ch = await seedChallenge(t);
      await t
        .http()
        .post(`/api/v1/challenges/${ch.id}/submit`)
        .set(a.auth)
        .send({ flag: 'FLAG{test}' });
      const spy = jest.spyOn(t.prisma.solve, 'findMany');
      const res = await Promise.all(
        Array.from({ length: 10 }, () => t.http().get('/api/v1/scoreboard/graph?top=3')),
      );
      expect(res.every((r) => r.status === 200 && r.body[0].points.at(-1).score === 499)).toBe(
        true,
      );
      expect(spy).toHaveBeenCalledTimes(1);
      spy.mockRestore();
    });
  });

  describe('categories & CTF config', () => {
    it('admin CRUD for categories (with CATEGORY_MASTER achievement); delete refused while used', async () => {
      const c = await t
        .http()
        .post('/api/v1/admin/categories')
        .set(root.auth)
        .send({ slug: 'osint', name: 'OSINT' })
        .expect(201);
      expect(
        await t.prisma.achievement.findUnique({ where: { code: 'CATEGORY_MASTER_OSINT' } }),
      ).not.toBeNull();
      await t
        .http()
        .post('/api/v1/admin/categories')
        .set(root.auth)
        .send({ slug: 'osint', name: 'Other' })
        .expect(409);
      await t
        .http()
        .patch(`/api/v1/admin/categories/${c.body.id}`)
        .set(root.auth)
        .send({ color: '#ff0000' })
        .expect(200);
      await t
        .http()
        .patch(`/api/v1/admin/categories/${c.body.id}`)
        .set(root.auth)
        .send({ name: 'WEB' })
        .expect(409);
      await t
        .http()
        .post('/api/v1/admin/categories')
        .set(author.auth)
        .send({ slug: 'x-cat', name: 'X' })
        .expect(403);
      await seedChallenge(t, { categoryId: catId });
      await t.http().delete(`/api/v1/admin/categories/${catId}`).set(root.auth).expect(409);
      await t.http().delete(`/api/v1/admin/categories/${c.body.id}`).set(root.auth).expect(204);
      await t
        .http()
        .patch(`/api/v1/admin/categories/${c.body.id}`)
        .set(root.auth)
        .send({ name: 'Gone' })
        .expect(404);
      const list = (await t.http().get('/api/v1/categories').expect(200)).body;
      expect(list).toEqual([expect.objectContaining({ slug: 'web', challengeCount: 1 })]);
    });

    it('CTF config: public status, admin patch validates the merged window', async () => {
      expect((await t.http().get('/api/v1/ctf').expect(200)).body).toMatchObject({
        phase: 'RUNNING',
        frozen: false,
        startsAt: null,
      });
      const start = new Date(Date.now() + 3600_000).toISOString();
      const res = await t
        .http()
        .patch('/api/v1/admin/config')
        .set(root.auth)
        .send({ startsAt: start, maxTeamSize: 3 })
        .expect(200);
      expect(res.body).toMatchObject({ phase: 'NOT_STARTED', maxTeamSize: 3, startsAt: start });
      await t
        .http()
        .patch('/api/v1/admin/config')
        .set(root.auth)
        .send({ endsAt: new Date().toISOString() })
        .expect(400);
      await t
        .http()
        .patch('/api/v1/admin/config')
        .set(root.auth)
        .send({ freezeAt: new Date(0).toISOString() })
        .expect(400);
      await t
        .http()
        .patch('/api/v1/admin/config')
        .set(author.auth)
        .send({ maxTeamSize: 9 })
        .expect(403);
      expect(
        (await t.http().get('/api/v1/admin/config').set(root.auth).expect(200)).body.maxTeamSize,
      ).toBe(3);
      expect(await t.prisma.auditLog.count({ where: { action: 'CTF_CONFIG_UPDATE' } })).toBe(1);
    });
  });
});
