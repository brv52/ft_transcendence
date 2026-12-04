import { createTestApp, type TestApp } from '../helpers/app';
import { actor, type Actor } from '../helpers/users';

describe('Team invites (e2e)', () => {
  let t: TestApp;
  let cap: Actor;
  let teamId: string;

  beforeAll(async () => {
    t = await createTestApp();
  });
  beforeEach(async () => {
    await t.reset();
    cap = await actor(t, 'captain');
    teamId = (
      await t.http().post('/api/v1/teams').set(cap.auth).send({ name: 'Red Team' }).expect(201)
    ).body.id;
  });
  afterAll(() => t.close());

  const invite = (username: string, by: Actor = cap) =>
    t.http().post(`/api/v1/teams/${teamId}/invites`).set(by.auth).send({ username });
  const mine = async (a: Actor) =>
    (await t.http().get('/api/v1/users/me/invites').set(a.auth).expect(200)).body;

  it('captain invites a user: invite listed for both sides and a notification is created', async () => {
    const bob = await actor(t, 'bob');
    const res = await invite('BOB').expect(201);
    expect(res.body).toMatchObject({ status: 'PENDING', user: { username: 'bob' } });
    expect(new Date(res.body.expiresAt).getTime() - Date.now()).toBeGreaterThan(6.9 * 86400_000);
    expect(await mine(bob)).toEqual([
      expect.objectContaining({
        id: res.body.id,
        team: expect.objectContaining({ name: 'Red Team' }),
      }),
    ]);
    const teamList = await t
      .http()
      .get(`/api/v1/teams/${teamId}/invites`)
      .set(cap.auth)
      .expect(200);
    expect(teamList.body).toHaveLength(1);
    expect(
      await t.prisma.notification.count({ where: { userId: bob.user.id, type: 'TEAM_INVITE' } }),
    ).toBe(1);
  });

  it('accepting joins the team; the invite cannot be reused', async () => {
    const bob = await actor(t, 'bob');
    const { id } = (await invite('bob').expect(201)).body;
    const res = await t.http().post(`/api/v1/invites/${id}/accept`).set(bob.auth).expect(200);
    expect(res.body).toMatchObject({ id: teamId });
    expect(await t.prisma.teamMember.findUnique({ where: { userId: bob.user.id } })).toMatchObject({
      teamId,
      role: 'MEMBER',
    });
    await t.http().post(`/api/v1/invites/${id}/accept`).set(bob.auth).expect(409);
    expect(await mine(bob)).toEqual([]);
  });

  it('declining marks it declined; revoked invites cannot be accepted', async () => {
    const bob = await actor(t, 'bob');
    const carol = await actor(t, 'carol');
    const a = (await invite('bob')).body.id;
    const b = (await invite('carol')).body.id;
    await t.http().post(`/api/v1/invites/${a}/decline`).set(bob.auth).expect(204);
    expect((await t.prisma.teamInvite.findUniqueOrThrow({ where: { id: a } })).status).toBe(
      'DECLINED',
    );
    await t.http().delete(`/api/v1/teams/${teamId}/invites/${b}`).set(cap.auth).expect(204);
    await t.http().post(`/api/v1/invites/${b}/accept`).set(carol.auth).expect(409);
    await t.http().delete(`/api/v1/teams/${teamId}/invites/${b}`).set(cap.auth).expect(404);
  });

  it('expired invites are hidden and cannot be accepted (marked EXPIRED lazily)', async () => {
    const bob = await actor(t, 'bob');
    const { id } = (await invite('bob')).body;
    await t.prisma.teamInvite.update({
      where: { id },
      data: { expiresAt: new Date(Date.now() - 1000) },
    });
    expect(await mine(bob)).toEqual([]);
    const res = await t.http().post(`/api/v1/invites/${id}/accept`).set(bob.auth).expect(409);
    expect(res.body.message).toMatch(/expired/);
    expect((await t.prisma.teamInvite.findUniqueOrThrow({ where: { id } })).status).toBe('EXPIRED');
    // an expired invite does not block a fresh one
    await invite('bob').expect(201);
  });

  it('only the invited user can act on an invite', async () => {
    await actor(t, 'bob');
    const eve = await actor(t, 'eve');
    const { id } = (await invite('bob')).body;
    await t.http().post(`/api/v1/invites/${id}/accept`).set(eve.auth).expect(404);
    await t.http().post(`/api/v1/invites/${id}/decline`).set(eve.auth).expect(404);
  });

  it('rejects inviting unknown users, yourself, users in a team and duplicates', async () => {
    const other = await actor(t, 'other');
    await t.http().post('/api/v1/teams').set(other.auth).send({ name: 'Other' }).expect(201);
    await actor(t, 'bob');
    await invite('ghost').expect(404);
    await invite('captain').expect(400);
    await invite('other').expect(409);
    await invite('bob').expect(201);
    await invite('bob').expect(409);
  });

  it('only the captain manages invites', async () => {
    const member = await actor(t, 'member');
    const code = (await t.http().get(`/api/v1/teams/${teamId}/invite-code`).set(cap.auth)).body
      .inviteCode;
    await t
      .http()
      .post('/api/v1/teams/join')
      .set(member.auth)
      .send({ inviteCode: code })
      .expect(200);
    await actor(t, 'bob');
    await invite('bob', member).expect(403);
    await t.http().get(`/api/v1/teams/${teamId}/invites`).set(member.auth).expect(403);
  });

  it('accepting is refused when the team filled up meanwhile, or when already in a team', async () => {
    await t.prisma.ctfConfig.create({ data: { name: 'CTF', maxTeamSize: 2 } });
    const bob = await actor(t, 'bob');
    const carol = await actor(t, 'carol');
    const ib = (await invite('bob').expect(201)).body.id;
    const ic = (await invite('carol').expect(201)).body.id;
    await t.http().post(`/api/v1/invites/${ib}/accept`).set(bob.auth).expect(200);
    const full = await t.http().post(`/api/v1/invites/${ic}/accept`).set(carol.auth).expect(409);
    expect(full.body.message).toMatch(/full/);
    // the failed accept rolled back: the invite is still pending
    expect((await t.prisma.teamInvite.findUniqueOrThrow({ where: { id: ic } })).status).toBe(
      'PENDING',
    );
    // inviting into a full team is refused up front
    await actor(t, 'dave');
    await invite('dave').expect(409);
  });
});
