import { randomUUID } from 'node:crypto';
import { createTestApp, type TestApp } from '../helpers/app';
import { actor, type Actor } from '../helpers/users';

describe('Notifications (e2e)', () => {
  let t: TestApp;
  let alice: Actor;
  let bob: Actor;

  beforeAll(async () => {
    t = await createTestApp();
  });
  beforeEach(async () => {
    await t.reset();
    alice = await actor(t, 'alice');
    bob = await actor(t, 'bob');
  });
  afterAll(() => t.close());

  const seed = async (userId: string, n: number, read = false) => {
    for (let i = 0; i < n; i++) {
      await t.prisma.notification.create({
        data: {
          userId,
          type: 'SYSTEM',
          payload: { i },
          readAt: read ? new Date() : null,
          createdAt: new Date(Date.now() - (n - i) * 1000),
        },
      });
    }
  };
  const list = (a: Actor, query = '') =>
    t.http().get(`/api/v1/notifications${query}`).set(a.auth).expect(200);

  it('lists only my notifications, newest first, paginated, with the unread count', async () => {
    await seed(alice.user.id, 3);
    await seed(alice.user.id, 2, true);
    await seed(bob.user.id, 4);
    const res = await list(alice, '?pageSize=2');
    expect(res.body).toMatchObject({ page: 1, pageSize: 2, total: 5, unread: 3 });
    expect(res.body.items).toHaveLength(2);
    const times = res.body.items.map((n: { createdAt: string }) => Date.parse(n.createdAt));
    expect(times[0]).toBeGreaterThan(times[1]);
    expect(res.body.items[0]).toEqual({
      id: expect.any(String),
      type: 'SYSTEM',
      payload: expect.any(Object),
      readAt: expect.any(String),
      createdAt: expect.any(String),
    });
  });

  it('?unread=1 filters to unread ones', async () => {
    await seed(alice.user.id, 2);
    await seed(alice.user.id, 3, true);
    const res = await list(alice, '?unread=1');
    expect(res.body.total).toBe(2);
    expect(res.body.items.every((n: { readAt: unknown }) => n.readAt === null)).toBe(true);
  });

  it('marks one read (idempotent); other users and unknown ids get 404', async () => {
    await seed(alice.user.id, 1);
    const [n] = (await list(alice)).body.items;
    const first = await t
      .http()
      .post(`/api/v1/notifications/${n.id}/read`)
      .set(alice.auth)
      .expect(200);
    expect(first.body.readAt).toEqual(expect.any(String));
    const again = await t
      .http()
      .post(`/api/v1/notifications/${n.id}/read`)
      .set(alice.auth)
      .expect(200);
    expect(again.body.readAt).toBe(first.body.readAt);
    await t.http().post(`/api/v1/notifications/${n.id}/read`).set(bob.auth).expect(404);
    await t.http().post(`/api/v1/notifications/${randomUUID()}/read`).set(alice.auth).expect(404);
    await t.http().post('/api/v1/notifications/not-a-uuid/read').set(alice.auth).expect(400);
    expect((await list(alice)).body.unread).toBe(0);
  });

  it('read-all only touches my unread notifications', async () => {
    await seed(alice.user.id, 3);
    await seed(alice.user.id, 1, true);
    await seed(bob.user.id, 2);
    const res = await t.http().post('/api/v1/notifications/read-all').set(alice.auth).expect(200);
    expect(res.body).toEqual({ updated: 3 });
    expect((await list(alice)).body.unread).toBe(0);
    expect((await list(bob)).body.unread).toBe(2);
  });

  it('requires authentication and validates the query', async () => {
    await t.http().get('/api/v1/notifications').expect(401);
    await t.http().post('/api/v1/notifications/read-all').expect(401);
    await t.http().get('/api/v1/notifications?pageSize=1000').set(alice.auth).expect(400);
  });

  it('a real event (team invite) appears in the invitee inbox', async () => {
    const team = (
      await t.http().post('/api/v1/teams').set(alice.auth).send({ name: 'Red Team' }).expect(201)
    ).body;
    await t
      .http()
      .post(`/api/v1/teams/${team.id}/invites`)
      .set(alice.auth)
      .send({ username: 'bob' })
      .expect(201);
    const res = await list(bob);
    expect(res.body.unread).toBe(1);
    expect(res.body.items[0]).toMatchObject({
      type: 'TEAM_INVITE',
      payload: expect.objectContaining({ teamName: 'Red Team' }),
    });
  });
});
