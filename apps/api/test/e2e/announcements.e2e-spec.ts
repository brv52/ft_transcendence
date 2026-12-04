import { randomUUID } from 'node:crypto';
import { io, type Socket } from 'socket.io-client';
import type { AddressInfo } from 'node:net';
import { createTestApp, type TestApp } from '../helpers/app';
import { eventually } from '../helpers/fake-orchestrator';
import { actor, type Actor } from '../helpers/users';

describe('Announcements and admin stats (e2e)', () => {
  let t: TestApp;
  let admin: Actor;
  let player: Actor;
  let url: string;

  beforeAll(async () => {
    t = await createTestApp();
    await t.app.listen(0, '127.0.0.1');
    url = `http://127.0.0.1:${(t.app.getHttpServer().address() as AddressInfo).port}`;
  });
  beforeEach(async () => {
    await t.reset();
    admin = await actor(t, 'root', { role: 'ADMIN' });
    player = await actor(t, 'alice');
  });
  afterAll(() => t.close());

  const connect = (token?: string) =>
    new Promise<Socket>((resolve, reject) => {
      const s = io(`${url}/ws`, {
        path: '/socket.io',
        transports: ['websocket'],
        auth: token ? { token } : {},
        forceNew: true,
      });
      s.on('connect', () => resolve(s));
      s.on('connect_error', reject);
    });

  it('admin creates an announcement: pushed live to signed-in users and guests, listed publicly, audited', async () => {
    const userSocket = await connect(player.token);
    const guestSocket = await connect();
    const got: unknown[] = [];
    userSocket.on('announcement:new', (p) => got.push(['user', p]));
    guestSocket.on('announcement:new', (p) => got.push(['guest', p]));
    try {
      const res = await t
        .http()
        .post('/api/v1/admin/announcements')
        .set(admin.auth)
        .send({ title: '  Hint drop ', body: 'Crypto hints are out' })
        .expect(201);
      expect(res.body).toEqual({
        id: expect.any(String),
        title: 'Hint drop',
        body: 'Crypto hints are out',
        createdAt: expect.any(String),
      });
      await eventually(async () => (got.length === 2 ? got : null));
      expect(got).toEqual(
        expect.arrayContaining([
          ['user', res.body],
          ['guest', res.body],
        ]),
      );
      const list = await t.http().get('/api/v1/announcements').expect(200);
      expect(list.body).toEqual([res.body]);
      expect(
        await t.prisma.auditLog.count({
          where: { action: 'ANNOUNCEMENT_CREATE', targetId: res.body.id },
        }),
      ).toBe(1);
    } finally {
      userSocket.disconnect();
      guestSocket.disconnect();
    }
  });

  it('only admins create or delete; input is validated; delete 404s on unknown ids', async () => {
    await t
      .http()
      .post('/api/v1/admin/announcements')
      .set(player.auth)
      .send({ title: 'x', body: 'y' })
      .expect(403);
    await t.http().post('/api/v1/admin/announcements').send({ title: 'x', body: 'y' }).expect(401);
    await t
      .http()
      .post('/api/v1/admin/announcements')
      .set(admin.auth)
      .send({ title: '', body: 'y' })
      .expect(400);
    await t
      .http()
      .post('/api/v1/admin/announcements')
      .set(admin.auth)
      .send({ title: 'x', body: 'y'.repeat(2001) })
      .expect(400);
    const { id } = (
      await t
        .http()
        .post('/api/v1/admin/announcements')
        .set(admin.auth)
        .send({ title: 'x', body: 'y' })
        .expect(201)
    ).body;
    await t.http().delete(`/api/v1/admin/announcements/${id}`).set(player.auth).expect(403);
    await t.http().delete(`/api/v1/admin/announcements/${id}`).set(admin.auth).expect(204);
    await t.http().delete(`/api/v1/admin/announcements/${id}`).set(admin.auth).expect(404);
    await t
      .http()
      .delete(`/api/v1/admin/announcements/${randomUUID()}`)
      .set(admin.auth)
      .expect(404);
    expect((await t.http().get('/api/v1/announcements').expect(200)).body).toEqual([]);
  });

  it('lists newest first, capped', async () => {
    for (let i = 0; i < 52; i++) {
      await t.prisma.announcement.create({
        data: { title: `n${i}`, body: 'b', createdAt: new Date(Date.now() + i * 1000) },
      });
    }
    const list = (await t.http().get('/api/v1/announcements').expect(200)).body;
    expect(list).toHaveLength(50);
    expect(list[0].title).toBe('n51');
  });

  it('GET /admin/stats returns the dashboard counters; admins only', async () => {
    await t.prisma.user.update({ where: { id: player.user.id }, data: { bannedAt: new Date() } });
    await t.redis.sadd('presence:online', player.user.id);
    const res = await t.http().get('/api/v1/admin/stats').set(admin.auth).expect(200);
    expect(res.body).toEqual({
      users: { total: 2, banned: 1, online: 1 },
      teams: 0,
      challenges: { published: 0, inReview: 0 },
      activeAttackboxes: 0,
      sandbox: null,
      solves: 0,
      submissions: { lastHour: 0, correctLastHour: 0 },
      activeInstances: 0,
      openFlagShareAlerts: 0,
    });
    const other = await actor(t, 'bob');
    await t.http().get('/api/v1/admin/stats').set(other.auth).expect(403);
  });
});
