import { createTestApp, type TestApp } from '../helpers/app';
import { category, challengePayload } from '../helpers/challenges';
import { actor, type Actor, teamActor } from '../helpers/users';

/**
 * Security review (P9.5, docs/security-review.md): every route taking an id is called by an
 * actor who must not use it. Ownership is enforced server-side (403 when the resource is known to
 * exist publicly, 404 when existence itself is private) and nothing is changed.
 */
describe('IDOR: cross-user access on every :id route (e2e)', () => {
  let t: TestApp;
  type TeamActor = Actor & { teamId: string; inviteCode: string };
  let alice: TeamActor; // captain of team A (victim)
  let bob: TeamActor; // captain of team B (attacker with a team)
  let mallory: Actor; // player without a team (attacker)
  let carol: Actor; // invited by alice
  let author1: Actor;
  let author2: Actor;
  let draftId: string;
  let hintId: string;
  let fileId: string;
  let inviteId: string;

  beforeAll(async () => {
    t = await createTestApp();
    await t.reset();
    alice = await teamActor(t, 'alice', 'team-a');
    bob = await teamActor(t, 'bob', 'team-b');
    mallory = await actor(t, 'mallory');
    carol = await actor(t, 'carol');
    author1 = await actor(t, 'author1', { role: 'AUTHOR' });
    author2 = await actor(t, 'author2', { role: 'AUTHOR' });

    const inv = await t
      .http()
      .post(`/api/v1/teams/${alice.teamId}/invites`)
      .set(alice.auth)
      .send({ username: 'carol' })
      .expect(201);
    inviteId = inv.body.id;

    const cat = await category(t);
    const draft = await t
      .http()
      .post('/api/v1/author/challenges')
      .set(author1.auth)
      .send(challengePayload(cat.id))
      .expect(201);
    draftId = draft.body.id;
    const hint = await t
      .http()
      .post(`/api/v1/author/challenges/${draftId}/hints`)
      .set(author1.auth)
      .send({ content: 'secret hint', cost: 10 })
      .expect(201);
    hintId = hint.body.id;
    const file = await t
      .http()
      .post(`/api/v1/author/challenges/${draftId}/files`)
      .set(author1.auth)
      .attach('file', Buffer.from('print("secret")\n'), 'solve.py')
      .expect(201);
    fileId = file.body.id;
  });
  afterAll(() => t.close());

  const api = (p: string) => `/api/v1${p}`;

  describe('teams (captain-only actions)', () => {
    // Every row has a body slot (null = none): with fewer values than parameters Jest would
    // pass its `done` callback in the last position.
    const forbidden: [string, string, (x: { a: TeamActor }) => string, object | null][] = [
      ['PATCH', 'rename', ({ a }) => `/teams/${a.teamId}`, { name: 'pwned' }],
      ['GET', 'read invite code', ({ a }) => `/teams/${a.teamId}/invite-code`, null],
      ['POST', 'rotate invite code', ({ a }) => `/teams/${a.teamId}/invite-code/rotate`, null],
      ['POST', 'invite someone', ({ a }) => `/teams/${a.teamId}/invites`, { username: 'mallory' }],
      ['GET', 'list invites', ({ a }) => `/teams/${a.teamId}/invites`, null],
      ['DELETE', 'revoke an invite', ({ a }) => `/teams/${a.teamId}/invites/${inviteId}`, null],
      [
        'PATCH',
        'promote a member',
        ({ a }) => `/teams/${a.teamId}/members/${a.user.id}`,
        { role: 'CAPTAIN' },
      ],
      ['DELETE', 'kick the captain', ({ a }) => `/teams/${a.teamId}/members/${a.user.id}`, null],
      ['DELETE', 'delete the team', ({ a }) => `/teams/${a.teamId}`, null],
    ];
    it.each(forbidden)(
      '%s team A (%s) as another captain or a teamless player → 403',
      async (method, _what, path, body) => {
        for (const who of [bob, mallory]) {
          const req = t
            .http()
            [method.toLowerCase() as 'get'](api(path({ a: alice })))
            .set(who.auth);
          const res = await (body ? req.send(body) : req);
          expect(res.status).toBe(403);
        }
      },
    );

    it('team A is untouched afterwards', async () => {
      const team = await t.prisma.team.findUniqueOrThrow({
        where: { id: alice.teamId },
        include: { members: true },
      });
      expect(team.name).toBe('team-a');
      expect(team.inviteCode).toBe(alice.inviteCode);
      expect(team.members).toEqual([
        expect.objectContaining({ userId: alice.user.id, role: 'CAPTAIN' }),
      ]);
      expect(
        await t.prisma.teamInvite.findUniqueOrThrow({ where: { id: inviteId } }),
      ).toMatchObject({ status: 'PENDING' });
    });

    it('team avatars can only be changed by the captain', async () => {
      await t
        .http()
        .put(api(`/teams/${alice.teamId}/avatar`))
        .set(bob.auth)
        .attach('file', Buffer.from('x'), 'a.png')
        .expect(403);
      await t
        .http()
        .delete(api(`/teams/${alice.teamId}/avatar`))
        .set(bob.auth)
        .expect(403);
    });
  });

  describe('per-user resources (existence is private → 404)', () => {
    it("someone else's invitation cannot be accepted or declined", async () => {
      await t
        .http()
        .post(api(`/invites/${inviteId}/accept`))
        .set(mallory.auth)
        .expect(404);
      await t
        .http()
        .post(api(`/invites/${inviteId}/decline`))
        .set(bob.auth)
        .expect(404);
      expect(
        await t.prisma.teamMember.findUnique({ where: { userId: mallory.user.id } }),
      ).toBeNull();
    });

    it("someone else's notification cannot be marked read", async () => {
      const n = await t.prisma.notification.findFirstOrThrow({ where: { userId: carol.user.id } });
      await t
        .http()
        .post(api(`/notifications/${n.id}/read`))
        .set(mallory.auth)
        .expect(404);
      expect(
        (await t.prisma.notification.findUniqueOrThrow({ where: { id: n.id } })).readAt,
      ).toBeNull();
      const list = await t.http().get(api('/notifications')).set(mallory.auth).expect(200);
      expect(list.body.items).toEqual([]);
    });

    it("someone else's session cannot be revoked", async () => {
      const mine = await t.http().get(api('/auth/sessions')).set(alice.auth).expect(200);
      const id = mine.body[0].id as string;
      await t
        .http()
        .delete(api(`/auth/sessions/${id}`))
        .set(mallory.auth)
        .expect(404);
      expect(await t.prisma.refreshToken.findUniqueOrThrow({ where: { id } })).toMatchObject({
        revokedAt: null,
      });
    });
  });

  describe('author challenges', () => {
    it("another author cannot read, edit, submit, delete or extend someone else's draft", async () => {
      const a = author2.auth;
      await t
        .http()
        .get(api(`/author/challenges/${draftId}`))
        .set(a)
        .expect(404);
      await t
        .http()
        .patch(api(`/author/challenges/${draftId}`))
        .set(a)
        .send({ title: 'pwned!' })
        .expect(404);
      await t
        .http()
        .post(api(`/author/challenges/${draftId}/submit-review`))
        .set(a)
        .expect(404);
      await t
        .http()
        .post(api(`/author/challenges/${draftId}/hints`))
        .set(a)
        .send({ content: 'x' })
        .expect(404);
      await t
        .http()
        .patch(api(`/author/hints/${hintId}`))
        .set(a)
        .send({ content: 'pwned' })
        .expect(404);
      await t
        .http()
        .delete(api(`/author/hints/${hintId}`))
        .set(a)
        .expect(404);
      await t
        .http()
        .post(api(`/author/challenges/${draftId}/files`))
        .set(a)
        .attach('file', Buffer.from('x'), 'x.txt')
        .expect(404);
      await t
        .http()
        .delete(api(`/author/challenges/${draftId}/files/${fileId}`))
        .set(a)
        .expect(404);
      await t
        .http()
        .delete(api(`/author/challenges/${draftId}`))
        .set(a)
        .expect(404);
      const list = await t.http().get(api('/author/challenges')).set(a).expect(200);
      expect(list.body).toEqual([]);
    });

    it('players are refused the author API entirely', async () => {
      await t
        .http()
        .get(api(`/author/challenges/${draftId}`))
        .set(mallory.auth)
        .expect(403);
      await t.http().get(api('/author/challenges')).set(mallory.auth).expect(403);
    });

    it('the draft, its hint and file are untouched', async () => {
      const c = await t.prisma.challenge.findUniqueOrThrow({
        where: { id: draftId },
        include: { hints: true, files: true },
      });
      expect(c).toMatchObject({ state: 'DRAFT', title: 'Login Bypass' });
      expect(c.hints).toEqual([expect.objectContaining({ id: hintId, content: 'secret hint' })]);
      expect(c.files).toHaveLength(1);
    });
  });

  describe('unpublished content is invisible to players', () => {
    it('a draft cannot be read, solved, listed or have its hints unlocked', async () => {
      await t
        .http()
        .get(api(`/challenges/${draftId}`))
        .set(bob.auth)
        .expect(404);
      await t
        .http()
        .get(api(`/challenges/${draftId}/solves`))
        .set(bob.auth)
        .expect(404);
      await t
        .http()
        .post(api(`/challenges/${draftId}/submit`))
        .set(bob.auth)
        .send({ flag: 'FLAG{s3cret}' })
        .expect(404);
      await t
        .http()
        .post(api(`/hints/${hintId}/unlock`))
        .set(bob.auth)
        .expect(404);
      await t
        .http()
        .post(api(`/challenges/${draftId}/instance`))
        .set(bob.auth)
        .expect(404);
      const list = await t.http().get(api('/challenges')).set(bob.auth).expect(200);
      expect(JSON.stringify(list.body)).not.toContain(draftId);
      expect(await t.prisma.solve.count()).toBe(0);
    });

    it("a draft's attachment cannot be downloaded, inspected or deleted", async () => {
      await t
        .http()
        .get(api(`/files/${fileId}`))
        .set(bob.auth)
        .expect(404);
      await t
        .http()
        .get(api(`/files/${fileId}/meta`))
        .set(bob.auth)
        .expect(404);
      const del = await t
        .http()
        .delete(api(`/files/${fileId}`))
        .set(bob.auth);
      expect([403, 404]).toContain(del.status);
      // Guests get the same 404 (no existence oracle).
      await t
        .http()
        .get(api(`/files/${fileId}`))
        .expect(404);
      expect(await t.prisma.file.findUnique({ where: { id: fileId } })).not.toBeNull();
    });
  });

  describe('admin API', () => {
    const routes: [string, () => string, object | null][] = [
      ['PATCH', () => `/admin/users/${alice.user.id}`, { role: 'ADMIN' }],
      ['DELETE', () => `/admin/users/${alice.user.id}`, null],
      ['POST', () => `/admin/users/${alice.user.id}/2fa/reset`, null],
      ['POST', () => `/admin/flag-share-alerts/00000000-0000-4000-8000-000000000000/resolve`, null],
      ['DELETE', () => `/admin/instances/00000000-0000-4000-8000-000000000000`, null],
      ['POST', () => `/admin/challenges/${draftId}/state`, { state: 'PUBLISHED' }],
      ['DELETE', () => `/admin/announcements/00000000-0000-4000-8000-000000000000`, null],
      ['PATCH', () => `/admin/categories/00000000-0000-4000-8000-000000000000`, { name: 'pwned' }],
      ['DELETE', () => `/admin/categories/00000000-0000-4000-8000-000000000000`, null],
    ];
    it.each(routes)(
      '%s admin route #%# is refused to players and authors (403) and to guests (401)',
      async (method, path, body) => {
        for (const [who, status] of [
          [mallory.auth, 403],
          [author1.auth, 403],
          [{}, 401],
        ] as const) {
          const req = t.http()[method.toLowerCase() as 'get'](api(path())).set(who);
          const res = await (body ? req.send(body) : req);
          expect(res.status).toBe(status);
        }
      },
    );

    it('nothing changed', async () => {
      expect(await t.prisma.user.findUniqueOrThrow({ where: { id: alice.user.id } })).toMatchObject(
        { role: 'PLAYER', username: 'alice' },
      );
      expect((await t.prisma.challenge.findUniqueOrThrow({ where: { id: draftId } })).state).toBe(
        'DRAFT',
      );
    });
  });

  describe('ids are validated before any lookup', () => {
    it.each([
      '/challenges/not-a-uuid',
      '/files/../../etc/passwd',
      '/teams/x/invite-code',
      '/notifications/1/read',
    ])('%s → 400/403/404, never 500', async (p) => {
      const res = await t.http().get(api(p)).set(alice.auth);
      expect([400, 403, 404]).toContain(res.status);
    });
  });
});
