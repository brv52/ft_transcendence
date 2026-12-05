import { ATTACKBOX_KEYS, decodeAttackboxState } from '@flaghub/shared';
import { jwtVerify } from 'jose';
import { AttackboxSyncService } from '../../src/attackbox/attackbox-sync.service';
import { TICKET_AUDIENCE, TICKET_ISSUER } from '../../src/attackbox/attackbox.service';
import { APP_SECRETS, type AppSecrets } from '../../src/secrets/secrets.types';
import { createTestApp, type TestApp } from '../helpers/app';
import { seedChallenge } from '../helpers/challenges';
import { eventually, FakeOrchestrator } from '../helpers/fake-orchestrator';
import { actor, teamActor } from '../helpers/users';

type TeamActor = Awaited<ReturnType<typeof teamActor>>;

describe('Attackbox (e2e)', () => {
  let t: TestApp;
  let orch: FakeOrchestrator;
  let alice: TeamActor;

  beforeAll(async () => {
    t = await createTestApp({
      ATTACKBOX_MAX_GLOBAL: '2',
      ATTACKBOX_TTL: '1800',
      ATTACKBOX_MAX_TTL: '3600',
    });
    orch = new FakeOrchestrator();
  });
  beforeEach(async () => {
    await t.reset();
    orch.reset();
    alice = await teamActor(t, 'alice');
  });
  afterAll(async () => {
    await orch.close();
    await t.close();
  });

  const http = () => t.http();
  const row = (id: string) => t.prisma.attackbox.findUniqueOrThrow({ where: { id } });
  const running = (id: string) =>
    eventually(async () => ((await row(id)).status === 'RUNNING' ? row(id) : null));
  const startBox = async (a: TeamActor) => {
    const res = await http().post('/api/v1/attackbox').set(a.auth).expect(202);
    await running(res.body.id);
    return res.body.id as string;
  };

  it('starts one box per team, reports it RUNNING with its terminal IP, and stops it', async () => {
    await http().get('/api/v1/attackbox').set(alice.auth).expect(204);
    const res = await http().post('/api/v1/attackbox').set(alice.auth).expect(202);
    expect(res.body).toMatchObject({
      status: 'STARTING',
      ips: [],
      sessions: 0,
      startedBy: { username: 'alice' },
    });
    // The job is enqueued and picked up asynchronously; wait for the fake orchestrator to record it.
    const startJob = await eventually(() =>
      Promise.resolve(orch.jobs.find((j) => j.id === `abx-start-${res.body.id}`)),
    );
    expect(startJob.data).toMatchObject({ kind: 'attackbox:start', teamId: alice.teamId });
    const r = await running(res.body.id);
    expect(r.containerId).toMatch(/^abx-/);
    expect(decodeAttackboxState(await t.redis.hget(ATTACKBOX_KEYS.state, r.id))).toEqual({
      s: 'RUNNING',
      e: r.expiresAt.getTime(),
      t: alice.teamId,
    });

    await t.redis.set(ATTACKBOX_KEYS.sessions(r.id), '2');
    const view = (await http().get('/api/v1/attackbox').set(alice.auth).expect(200)).body;
    expect(view).toMatchObject({
      status: 'RUNNING',
      sessions: 2,
      ips: [{ network: `fh-term-${alice.teamId}`, ip: '172.30.0.2', label: 'Terminal' }],
    });
    // A second box for the same team → 409 with the current one.
    const dup = await http().post('/api/v1/attackbox').set(alice.auth).expect(409);
    expect(dup.body.details.attackbox.id).toBe(r.id);

    await http().delete('/api/v1/attackbox').set(alice.auth).expect(202);
    await eventually(async () => (await row(r.id)).status === 'STOPPED');
    expect(await t.redis.hget(ATTACKBOX_KEYS.state, r.id)).toBeNull();
    await http().get('/api/v1/attackbox').set(alice.auth).expect(204);
    await http().delete('/api/v1/attackbox').set(alice.auth).expect(404);
  });

  it('enforces ATTACKBOX_MAX_GLOBAL with 429 ATTACKBOX_LIMIT; no team → 403; guests 401', async () => {
    await startBox(alice);
    await startBox(await teamActor(t, 'bob'));
    const res = await http()
      .post('/api/v1/attackbox')
      .set((await teamActor(t, 'carol')).auth)
      .expect(429);
    expect(res.body).toMatchObject({
      code: 'ATTACKBOX_LIMIT',
      details: { scope: 'global', limit: 2 },
    });
    await http()
      .post('/api/v1/attackbox')
      .set((await actor(t, 'loner')).auth)
      .expect(403);
    await http().post('/api/v1/attackbox').expect(401);
  });

  it('issues a 60 s ticket bound to user, team and box, only while RUNNING and only to the team', async () => {
    await http().post('/api/v1/attackbox/ticket').set(alice.auth).expect(409);
    const id = await startBox(alice);
    const res = await http().post('/api/v1/attackbox/ticket').set(alice.auth).expect(200);
    const m = /^\/terminal\/([0-9a-f-]{36})\/\?t=(.+)$/.exec(res.body.url);
    expect(m?.[1]).toBe(id);
    const key = new TextEncoder().encode(t.app.get<AppSecrets>(APP_SECRETS).terminalTicketSecret);
    const { payload } = await jwtVerify(decodeURIComponent(m![2]!), key, {
      issuer: TICKET_ISSUER,
      audience: TICKET_AUDIENCE,
      algorithms: ['HS256'],
    });
    expect(payload).toMatchObject({ sub: alice.user.id, tid: alice.teamId, abx: id });
    expect(payload.sid).toMatch(/^[0-9a-f]{32}$/);
    expect(payload.exp! - payload.iat!).toBe(60);
    // Two tickets never share an id.
    const again = (await http().post('/api/v1/attackbox/ticket').set(alice.auth).expect(200)).body
      .url;
    expect(again).not.toBe(res.body.url);
    expect(
      await t.prisma.auditLog.count({ where: { action: 'TERMINAL_TICKET', targetId: id } }),
    ).toBe(2);

    // An admin outside the team gets no ticket for it (403: not in a team).
    const admin = await actor(t, 'root', { role: 'ADMIN' });
    await http().post('/api/v1/attackbox/ticket').set(admin.auth).expect(403);
    // Another team's member gets nothing either (their own team has no box).
    await http()
      .post('/api/v1/attackbox/ticket')
      .set((await teamActor(t, 'mallory')).auth)
      .expect(409);
  });

  it('extends up to ATTACKBOX_MAX_TTL after creation', async () => {
    const id = await startBox(alice);
    const before = await row(id);
    const res = await http().post('/api/v1/attackbox/extend').set(alice.auth).expect(200);
    const after = new Date(res.body.expiresAt).getTime();
    expect(after).toBe(
      Math.min(before.expiresAt.getTime() + 1800_000, before.createdAt.getTime() + 3600_000),
    );
    await http().post('/api/v1/attackbox/extend').set(alice.auth).expect(409);
    expect(decodeAttackboxState(await t.redis.hget(ATTACKBOX_KEYS.state, id))?.e).toBe(after);
  });

  it('applies orchestrator events: idle expiry, network attach, failures and the start timeout', async () => {
    const sync = t.app.get(AttackboxSyncService);
    const id = await startBox(alice);
    const ch = await seedChallenge(t, { title: 'Corp Breach' });
    const instance = await t.prisma.instance.create({
      data: {
        challengeId: ch.id,
        teamId: alice.teamId,
        startedById: alice.user.id,
        status: 'RUNNING',
        expiresAt: new Date(Date.now() + 60_000),
      },
    });
    await sync.onMessage(
      ATTACKBOX_KEYS.updatedChannel,
      JSON.stringify({
        attackboxId: id,
        ips: [
          { network: `fh-term-${alice.teamId}`, ip: '172.30.0.2' },
          { network: `fh-${instance.id}-dmz`, ip: '10.9.0.5', instanceId: instance.id, net: 'dmz' },
        ],
      }),
    );
    const view = (await http().get('/api/v1/attackbox').set(alice.auth)).body;
    expect(view.ips.map((i: { label: string }) => i.label)).toEqual([
      'Terminal',
      'Corp Breach · dmz',
    ]);
    await sync.onMessage(ATTACKBOX_KEYS.updatedChannel, 'not json');
    await sync.onMessage(
      ATTACKBOX_KEYS.expiredChannel,
      JSON.stringify({ attackboxId: id, reason: 'bogus' }),
    );
    expect((await row(id)).status).toBe('RUNNING');
    await sync.onMessage(
      ATTACKBOX_KEYS.expiredChannel,
      JSON.stringify({ attackboxId: id, reason: 'idle' }),
    );
    expect(await row(id)).toMatchObject({ status: 'STOPPED', error: 'IDLE' });

    orch.mode = 'fail';
    orch.failReason = 'IMAGE_NOT_FOUND: flaghub/attackbox:latest';
    const failed = (await http().post('/api/v1/attackbox').set(alice.auth).expect(202)).body.id;
    await eventually(async () => (await row(failed)).status === 'FAILED');
    expect((await http().get('/api/v1/attackbox').set(alice.auth)).status).toBe(204);
    expect((await row(failed)).error).toBe('IMAGE_NOT_FOUND');
    await eventually(async () => orch.jobs.find((j) => j.id === `abx-stop-${failed}-cleanup`));

    // Never picked up: the sweep fails it after the start timeout.
    orch.mode = 'ok';
    await orch.pause();
    const stuck = (await http().post('/api/v1/attackbox').set(alice.auth).expect(202)).body.id;
    await t.prisma
      .$executeRaw`UPDATE "Attackbox" SET "updatedAt" = now() - interval '10 minutes' WHERE id = ${stuck}::uuid`;
    await sync.sweep();
    expect(await row(stuck)).toMatchObject({ status: 'FAILED', error: 'START_TIMEOUT' });
    orch.resume();
  });

  it('admins list and kill boxes (audited); players are refused', async () => {
    const admin = await actor(t, 'root', { role: 'ADMIN' });
    const id = await startBox(alice);
    await http().get('/api/v1/admin/attackboxes').set(alice.auth).expect(403);
    const list = (
      await http().get('/api/v1/admin/attackboxes?active=true').set(admin.auth).expect(200)
    ).body;
    expect(list).toMatchObject({
      total: 1,
      items: [{ id, status: 'RUNNING', team: { id: alice.teamId } }],
    });
    expect(list.items[0].containerId).toMatch(/^abx-/);
    await http().delete(`/api/v1/admin/attackboxes/${id}`).set(admin.auth).expect(202);
    await eventually(async () => (await row(id)).status === 'STOPPED');
    await http().delete(`/api/v1/admin/attackboxes/${id}`).set(admin.auth).expect(409);
    expect(await t.prisma.auditLog.count({ where: { action: 'ATTACKBOX_KILL' } })).toBe(1);
  });

  it('is 404 everywhere when ATTACKBOX_ENABLED=false (and /meta says so)', async () => {
    const off = await createTestApp({ ATTACKBOX_ENABLED: 'false' });
    try {
      const a = await teamActor(off, 'zed');
      await off.http().post('/api/v1/attackbox').set(a.auth).expect(404);
      await off.http().get('/api/v1/attackbox').set(a.auth).expect(404);
      await off.http().post('/api/v1/attackbox/ticket').set(a.auth).expect(404);
      expect((await off.http().get('/api/v1/meta').expect(200)).body.attackbox).toEqual({
        enabled: false,
      });
    } finally {
      await off.close();
    }
  });
});
