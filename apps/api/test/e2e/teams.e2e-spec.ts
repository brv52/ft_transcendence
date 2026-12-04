import { createTestApp, type TestApp } from '../helpers/app';
import { actor, type Actor, seedUser } from '../helpers/users';

describe('Teams (e2e)', () => {
  let t: TestApp;

  beforeAll(async () => {
    t = await createTestApp();
  });
  beforeEach(() => t.reset());
  afterAll(() => t.close());

  const createTeam = async (a: Actor, name = 'Red Team') => {
    const res = await t.http().post('/api/v1/teams').set(a.auth).send({ name }).expect(201);
    return res.body as { id: string; slug: string; inviteCode: string };
  };
  const join = (a: Actor, inviteCode: string) =>
    t.http().post('/api/v1/teams/join').set(a.auth).send({ inviteCode });
  const membership = (userId: string) => t.prisma.teamMember.findUnique({ where: { userId } });

  /** Inserts a challenge + solve for the team (scoring arrives later; rows are enough here). */
  async function addSolve(teamId: string, userId: string) {
    const category = await t.prisma.category.upsert({
      where: { slug: 'web' },
      create: { slug: 'web', name: 'Web' },
      update: {},
    });
    const ch = await t.prisma.challenge.create({
      data: {
        slug: `c-${Math.random().toString(36).slice(2, 8)}`,
        title: 'C',
        description: 'd',
        categoryId: category.id,
        difficulty: 'EASY',
        state: 'PUBLISHED',
        flags: { create: [{ name: 'flag', label: 'Flag', type: 'STATIC', hash: 'x' }] },
      },
      include: { flags: true },
    });
    await t.prisma.solve.create({
      data: { challengeId: ch.id, challengeFlagId: ch.flags[0]!.id, teamId, userId },
    });
    return ch;
  }

  describe('create', () => {
    it('creates a team with the creator as captain and a valid invite code', async () => {
      const a = await actor(t, 'alice');
      const team = await createTeam(a, 'Red Team');
      expect(team).toMatchObject({ name: 'Red Team', slug: 'red-team' });
      expect(team.inviteCode).toMatch(/^[A-Z2-7]{12}$/);
      expect(await membership(a.user.id)).toMatchObject({ teamId: team.id, role: 'CAPTAIN' });
      expect(await t.prisma.auditLog.count({ where: { action: 'TEAM_CREATE' } })).toBe(1);
    });

    it('refuses a second team for the same user, duplicate and slug-colliding names', async () => {
      const a = await actor(t, 'alice');
      const b = await actor(t, 'bob');
      await createTeam(a, 'Red Team');
      await t.http().post('/api/v1/teams').set(a.auth).send({ name: 'Other' }).expect(409);
      const dup = await t
        .http()
        .post('/api/v1/teams')
        .set(b.auth)
        .send({ name: 'RED TEAM' })
        .expect(409);
      expect(dup.body.details[0].path).toEqual(['name']);
      await t.http().post('/api/v1/teams').set(b.auth).send({ name: 'red-team' }).expect(409);
    });

    it('validates input and requires authentication', async () => {
      const a = await actor(t, 'alice');
      await t.http().post('/api/v1/teams').set(a.auth).send({ name: 'x' }).expect(400);
      await t.http().post('/api/v1/teams').set(a.auth).send({ name: '<script>' }).expect(400);
      await t.http().post('/api/v1/teams').send({ name: 'Valid' }).expect(401);
    });

    it('falls back to a random slug when the name has no slug characters', async () => {
      const a = await actor(t, 'alice');
      const team = await createTeam(a, '...');
      expect(team.slug).toMatch(/^team-[0-9a-f]{8}$/);
    });
  });

  describe('join with invite code', () => {
    it('joins (case-insensitive code), notifies members, rejects a second team', async () => {
      const a = await actor(t, 'alice');
      const b = await actor(t, 'bob');
      const team = await createTeam(a);
      const res = await join(b, team.inviteCode.toLowerCase()).expect(200);
      expect(res.body).toMatchObject({ id: team.id, slug: team.slug });
      expect(await membership(b.user.id)).toMatchObject({ teamId: team.id, role: 'MEMBER' });
      expect(
        await t.prisma.notification.count({ where: { userId: a.user.id, type: 'TEAM_JOIN' } }),
      ).toBe(1);
      await join(b, team.inviteCode).expect(409);
    });

    it('rejects unknown and malformed codes', async () => {
      const a = await actor(t, 'alice');
      await join(a, 'AAAAAAAAAAAA').expect(404);
      await join(a, 'short').expect(400);
      await join(a, '000000000000').expect(400); // not base32
    });

    it('enforces maxTeamSize from CtfConfig', async () => {
      await t.prisma.ctfConfig.create({ data: { name: 'CTF', maxTeamSize: 2 } });
      const a = await actor(t, 'alice');
      const team = await createTeam(a);
      await join(await actor(t, 'bob'), team.inviteCode).expect(200);
      const res = await join(await actor(t, 'carol'), team.inviteCode).expect(409);
      expect(res.body.details).toEqual({ maxTeamSize: 2 });
    });

    it('two simultaneous joins at the size limit: exactly one wins', async () => {
      await t.prisma.ctfConfig.create({ data: { name: 'CTF', maxTeamSize: 2 } });
      const a = await actor(t, 'alice');
      const team = await createTeam(a);
      const [b, c, d] = await Promise.all([actor(t, 'bob'), actor(t, 'carol'), actor(t, 'dave')]);
      const results = await Promise.all([b, c, d].map((x) => join(x, team.inviteCode)));
      expect(results.map((r) => r.status).sort()).toEqual([200, 409, 409]);
      expect(await t.prisma.teamMember.count({ where: { teamId: team.id } })).toBe(2);
    });

    it('rotating the code invalidates the old one (captain only)', async () => {
      const a = await actor(t, 'alice');
      const b = await actor(t, 'bob');
      const team = await createTeam(a);
      await join(b, team.inviteCode).expect(200);
      await t.http().post(`/api/v1/teams/${team.id}/invite-code/rotate`).set(b.auth).expect(403);
      const rotated = await t
        .http()
        .post(`/api/v1/teams/${team.id}/invite-code/rotate`)
        .set(a.auth)
        .expect(200);
      expect(rotated.body.inviteCode).not.toBe(team.inviteCode);
      await join(await actor(t, 'carol'), team.inviteCode).expect(404);
      // any member can read the current code, outsiders cannot
      const read = await t
        .http()
        .get(`/api/v1/teams/${team.id}/invite-code`)
        .set(b.auth)
        .expect(200);
      expect(read.body.inviteCode).toBe(rotated.body.inviteCode);
      await t
        .http()
        .get(`/api/v1/teams/${team.id}/invite-code`)
        .set((await actor(t, 'eve')).auth)
        .expect(403);
    });
  });

  describe('update & delete', () => {
    it('captain renames (slug follows); members and outsiders cannot; admin can', async () => {
      const a = await actor(t, 'alice');
      const b = await actor(t, 'bob');
      const root = await actor(t, 'root', { role: 'ADMIN' });
      const team = await createTeam(a);
      await join(b, team.inviteCode);
      const res = await t
        .http()
        .patch(`/api/v1/teams/${team.id}`)
        .set(a.auth)
        .send({ name: 'Blue Team' })
        .expect(200);
      expect(res.body.slug).toBe('blue-team');
      await t
        .http()
        .patch(`/api/v1/teams/${team.id}`)
        .set(b.auth)
        .send({ name: 'Hijack' })
        .expect(403);
      await t
        .http()
        .patch(`/api/v1/teams/${team.id}`)
        .set(root.auth)
        .send({ description: 'by admin' })
        .expect(200);
      await t.http().patch(`/api/v1/teams/${team.id}`).set(a.auth).send({}).expect(400);
    });

    it('admin gets 404 for a missing team; non-uuid ids are 400', async () => {
      const root = await actor(t, 'root', { role: 'ADMIN' });
      await t
        .http()
        .patch('/api/v1/teams/00000000-0000-4000-8000-000000000000')
        .set(root.auth)
        .send({ name: 'Nope' })
        .expect(404);
      await t.http().patch('/api/v1/teams/abc').set(root.auth).send({ name: 'Nope' }).expect(400);
    });

    it('captain deletes a team without solves; members are notified and freed', async () => {
      const a = await actor(t, 'alice');
      const b = await actor(t, 'bob');
      const team = await createTeam(a);
      await join(b, team.inviteCode);
      await t.http().delete(`/api/v1/teams/${team.id}`).set(a.auth).expect(204);
      expect(await t.prisma.team.count()).toBe(0);
      expect(await membership(b.user.id)).toBeNull();
      expect(
        await t.prisma.notification.count({ where: { userId: b.user.id, type: 'TEAM_KICK' } }),
      ).toBe(1);
    });

    it('a team with solves can only be deleted by an admin', async () => {
      const a = await actor(t, 'alice');
      const root = await actor(t, 'root', { role: 'ADMIN' });
      const team = await createTeam(a);
      await addSolve(team.id, a.user.id);
      await t.http().delete(`/api/v1/teams/${team.id}`).set(a.auth).expect(409);
      await t.http().delete(`/api/v1/teams/${team.id}`).set(root.auth).expect(204);
      expect(
        await t.prisma.auditLog.count({ where: { action: 'TEAM_DELETE', actorId: root.user.id } }),
      ).toBe(1);
    });
  });

  describe('members: leave, kick, transfer', () => {
    async function trio() {
      const a = await actor(t, 'alice');
      const b = await actor(t, 'bob');
      const c = await actor(t, 'carol');
      const team = await createTeam(a);
      await join(b, team.inviteCode).expect(200);
      await join(c, team.inviteCode).expect(200);
      return { a, b, c, team };
    }
    const del = (a: Actor, teamId: string, userId: string) =>
      t.http().delete(`/api/v1/teams/${teamId}/members/${userId}`).set(a.auth);

    it('a member can leave', async () => {
      const { b, team } = await trio();
      await del(b, team.id, b.user.id).expect(204);
      expect(await membership(b.user.id)).toBeNull();
    });

    it('a captain must transfer captaincy before leaving', async () => {
      const { a, b, team } = await trio();
      const res = await del(a, team.id, a.user.id).expect(409);
      expect(res.body.message).toMatch(/Transfer captaincy/);
      await t
        .http()
        .patch(`/api/v1/teams/${team.id}/members/${b.user.id}`)
        .set(a.auth)
        .send({ role: 'CAPTAIN' })
        .expect(204);
      expect(await membership(b.user.id)).toMatchObject({ role: 'CAPTAIN' });
      expect(await membership(a.user.id)).toMatchObject({ role: 'MEMBER' });
      await del(a, team.id, a.user.id).expect(204);
    });

    it('the last member leaving deletes a team without solves, keeps one with solves', async () => {
      const a = await actor(t, 'alice');
      const team = await createTeam(a);
      await del(a, team.id, a.user.id).expect(204);
      expect(await t.prisma.team.count()).toBe(0);

      const b = await actor(t, 'bob');
      const team2 = await createTeam(b, 'Solvers');
      await addSolve(team2.id, b.user.id);
      await del(b, team2.id, b.user.id).expect(204);
      expect(await t.prisma.team.findUnique({ where: { id: team2.id } })).not.toBeNull();
    });

    it('captain kicks a member (notified); members cannot kick; kicking an outsider is 404', async () => {
      const { a, b, c, team } = await trio();
      await del(b, team.id, c.user.id).expect(403);
      await del(a, team.id, c.user.id).expect(204);
      expect(
        await t.prisma.notification.count({ where: { userId: c.user.id, type: 'TEAM_KICK' } }),
      ).toBe(1);
      const outsider = await actor(t, 'olga');
      await del(a, team.id, outsider.user.id).expect(404);
    });

    it('a captain cannot kick members of another team', async () => {
      const { a } = await trio();
      const x = await actor(t, 'xavier');
      const other = await createTeam(x, 'Other');
      const y = await actor(t, 'yann');
      await join(y, other.inviteCode);
      await del(a, other.id, y.user.id).expect(403);
    });

    it('admin removing the captain promotes the longest-serving member', async () => {
      const { a, b, team } = await trio();
      const root = await actor(t, 'root', { role: 'ADMIN' });
      await del(root, team.id, a.user.id).expect(204);
      expect(await membership(b.user.id)).toMatchObject({ role: 'CAPTAIN' });
    });

    it('transfer: only to a member of the team; idempotent for the current captain; members cannot transfer', async () => {
      const { a, b, team } = await trio();
      const outsider = await actor(t, 'olga');
      await t
        .http()
        .patch(`/api/v1/teams/${team.id}/members/${outsider.user.id}`)
        .set(a.auth)
        .send({ role: 'CAPTAIN' })
        .expect(404);
      await t
        .http()
        .patch(`/api/v1/teams/${team.id}/members/${a.user.id}`)
        .set(a.auth)
        .send({ role: 'CAPTAIN' })
        .expect(204);
      await t
        .http()
        .patch(`/api/v1/teams/${team.id}/members/${b.user.id}`)
        .set(b.auth)
        .send({ role: 'CAPTAIN' })
        .expect(403);
      await t
        .http()
        .patch(`/api/v1/teams/${team.id}/members/${b.user.id}`)
        .set(a.auth)
        .send({ role: 'MEMBER' })
        .expect(400);
      expect(await t.prisma.teamMember.count({ where: { teamId: team.id, role: 'CAPTAIN' } })).toBe(
        1,
      );
    });
  });

  describe('public views', () => {
    it('lists teams with search and pagination, without invite codes', async () => {
      for (const [u, n] of [
        ['aaa', 'Alpha'],
        ['bbb', 'Bravo'],
        ['ccc', 'Charlie'],
      ] as const) {
        await createTeam(await actor(t, u), n);
      }
      const all = await t.http().get('/api/v1/teams?pageSize=2').expect(200);
      expect(all.body).toMatchObject({ page: 1, pageSize: 2, total: 3 });
      expect(all.body.items.map((x: { name: string }) => x.name)).toEqual(['Alpha', 'Bravo']);
      expect(all.body.items[0]).toMatchObject({ memberCount: 1, solveCount: 0, score: 0, rank: 1 });
      expect(JSON.stringify(all.body)).not.toMatch(/inviteCode/);
      const search = await t.http().get('/api/v1/teams?q=arl').expect(200);
      expect(search.body.items.map((x: { name: string }) => x.name)).toEqual(['Charlie']);
    });

    it('shows a team by slug with members and visible solves only', async () => {
      const a = await actor(t, 'alice');
      const team = await createTeam(a);
      const ch = await addSolve(team.id, a.user.id);
      const draft = await addSolve(team.id, a.user.id);
      await t.prisma.challenge.update({ where: { id: draft.id }, data: { state: 'DRAFT' } });
      const res = await t.http().get(`/api/v1/teams/${team.slug}`).expect(200);
      expect(res.body.members).toEqual([
        expect.objectContaining({ username: 'alice', role: 'CAPTAIN' }),
      ]);
      expect(res.body.solves).toHaveLength(1);
      expect(res.body.solves[0].challenge.slug).toBe(ch.slug);
      expect(res.body).not.toHaveProperty('inviteCode');
      expect(res.body).toMatchObject({ score: 499, rank: 1 }); // the draft solve does not count
      await t.http().get('/api/v1/teams/nope').expect(404);
    });
  });

  describe('team guards use live membership, not the token', () => {
    it('a stale token of a kicked captain no longer grants captain actions', async () => {
      const a = await actor(t, 'alice');
      const b = await actor(t, 'bob');
      const team = await createTeam(a);
      await join(b, team.inviteCode);
      await t
        .http()
        .patch(`/api/v1/teams/${team.id}/members/${b.user.id}`)
        .set(a.auth)
        .send({ role: 'CAPTAIN' })
        .expect(204);
      // alice's access token is unchanged but she is no longer captain
      await t.http().post(`/api/v1/teams/${team.id}/invite-code/rotate`).set(a.auth).expect(403);
    });

    it('banned users cannot be found to invite', async () => {
      const a = await actor(t, 'alice');
      const team = await createTeam(a);
      await seedUser(t, 'evil', { bannedAt: new Date() });
      await t
        .http()
        .post(`/api/v1/teams/${team.id}/invites`)
        .set(a.auth)
        .send({ username: 'evil' })
        .expect(404);
    });
  });
});
