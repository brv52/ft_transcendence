import { decodeInstanceState, INSTANCE_KEYS } from '@flaghub/shared';
import type { Queue } from 'bullmq';
import { FlagService } from '../../src/challenges/flag.service';
import {
  InstanceEventsService,
  type InstanceStatusEvent,
} from '../../src/instances/instance-events.service';
import {
  InstanceSyncService,
  parseJobId,
  publicError,
} from '../../src/instances/instance-sync.service';
import { INSTANCE_QUEUE } from '../../src/instances/instances.service';
import { LockBusyError, withLock } from '../../src/redis/lock';
import { createTestApp, type TestApp } from '../helpers/app';
import { seedChallenge } from '../helpers/challenges';
import { eventually, FakeOrchestrator } from '../helpers/fake-orchestrator';
import { actor, type Actor, teamActor } from '../helpers/users';

type TeamActor = Awaited<ReturnType<typeof teamActor>>;

describe('Instances (e2e)', () => {
  let t: TestApp;
  let orch: FakeOrchestrator;
  let sync: InstanceSyncService;
  let queue: Queue;
  let events: InstanceStatusEvent[];
  let unsubscribe: () => void;
  let alice: TeamActor;

  beforeAll(async () => {
    t = await createTestApp({
      INSTANCE_MAX_PER_TEAM: '2',
      INSTANCE_MAX_GLOBAL: '3',
      INSTANCE_DEFAULT_TTL: '1800',
      INSTANCE_MAX_TTL: '3600',
    });
    orch = new FakeOrchestrator();
    sync = t.app.get(InstanceSyncService);
    queue = t.app.get<Queue>(INSTANCE_QUEUE);
  });
  beforeEach(async () => {
    await t.reset();
    orch.reset();
    orch.resume();
    events = [];
    unsubscribe = t.app.get(InstanceEventsService).onStatus((e) => events.push(e));
    alice = await teamActor(t, 'alice');
  });
  afterEach(() => unsubscribe());
  afterAll(async () => {
    await orch.close();
    await t.close();
  });

  const instanceChallenge = (over: Parameters<typeof seedChallenge>[1] = {}) =>
    seedChallenge(t, {
      instanceType: 'HTTP',
      imageName: 'flaghub/chal-web:latest',
      internalPort: 8080,
      ...over,
    });
  const seedMany = async (n: number) => {
    const out = [];
    for (let i = 0; i < n; i++) out.push(await instanceChallenge());
    return out;
  };
  const start = (a: Actor, id: string) =>
    t.http().post(`/api/v1/challenges/${id}/instance`).set(a.auth);
  const get = (a: Actor, id: string) =>
    t.http().get(`/api/v1/challenges/${id}/instance`).set(a.auth);
  const stop = (a: Actor, id: string) =>
    t.http().delete(`/api/v1/challenges/${id}/instance`).set(a.auth);
  const row = (id: string) =>
    t.prisma.instance.findUniqueOrThrow({ where: { id }, include: { containers: true } });
  const portOf = (r: { endpoints: unknown }) => (r.endpoints as { port: number }[])[0]!.port;
  const running = (id: string) =>
    eventually(async () => ((await row(id)).status === 'RUNNING' ? row(id) : null));
  const stateEntry = async (id: string) =>
    decodeInstanceState(await t.redis.hget(INSTANCE_KEYS.state, id));

  describe('start', () => {
    it('enqueues a hardened start job, then turns RUNNING with a connection string once the worker reports', async () => {
      const ch = await instanceChallenge({
        flagType: 'DYNAMIC',
        instanceTtlSec: 900,
      });
      const res = await start(alice, ch.id).expect(202);
      expect(res.body).toMatchObject({
        challengeId: ch.id,
        status: 'STARTING',
        host: null,
        port: null,
        connection: null,
      });
      const expiresIn = new Date(res.body.expiresAt).getTime() - Date.now();
      expect(expiresIn).toBeGreaterThan(890_000);
      expect(expiresIn).toBeLessThanOrEqual(900_000);

      const r = await running(res.body.id);
      expect(portOf(r)).toBeGreaterThanOrEqual(42000);
      expect(r.containers).toEqual([
        expect.objectContaining({ hostName: 'main', containerId: expect.stringMatching(/^ctr-/) }),
      ]);
      expect(r.kind).toBe('SINGLE');

      const job = orch.startJob(res.body.id)!;
      expect(job).toMatchObject({
        teamId: alice.teamId,
        slug: ch.slug,
        deploy: {
          kind: 'single',
          hosts: [
            {
              name: 'main',
              image: 'flaghub/chal-web:latest',
              security: 'strict',
              readonlyRootfs: false,
              expose: [{ port: 8080, protocol: 'http' }],
            },
          ],
        },
        limits: { memory: '256m', cpus: 0.5, pids: 128 },
      });
      // The per-team dynamic flag is injected (v1 derivation for the flag named "flag").
      expect(job.env).toEqual({
        FLAG: t.app.get(FlagService).dynamicFlag(ch, 'flag', alice.teamId),
      });
      expect(
        orch.jobs.find((j) => 'instanceId' in j.data && j.data.instanceId === res.body.id)!.id,
      ).toBe(`start-${res.body.id}`);

      const view = (await get(alice, ch.id).expect(200)).body;
      // Another team sees no instance for the same challenge.
      const other = await teamActor(t, 'mallory');
      await get(other, ch.id).expect(204);
      expect(view).toMatchObject({
        status: 'RUNNING',
        host: 'localhost',
        port: portOf(r),
        connection: `http://localhost:${portOf(r)}`,
        error: null,
      });
      expect(await stateEntry(res.body.id)).toEqual({ s: 'RUNNING', e: r.expiresAt.getTime() });
      expect(events.map((e) => e.status)).toEqual(['STARTING', 'RUNNING']);
      expect(events[1]).toMatchObject({
        teamId: alice.teamId,
        instanceId: res.body.id,
        port: portOf(r),
        host: 'localhost',
      });

      const list = (await t.http().get('/api/v1/instances').set(alice.auth).expect(200)).body;
      expect(list).toHaveLength(1);
      expect(list[0]).toMatchObject({ id: res.body.id, challengeTitle: ch.title });
    });

    it('TCP challenges get an nc connection string; static-flag challenges get no FLAG env; TTL is capped', async () => {
      const ch = await instanceChallenge({
        instanceType: 'TCP',
        internalPort: 1337,
        readonlyRootfs: true,
        // above INSTANCE_MAX_TTL of the test env (3600): capped at start
        instanceTtlSec: 7200,
      });
      const res = await start(alice, ch.id).expect(202);
      const r = await running(res.body.id);
      expect((await get(alice, ch.id)).body.connection).toBe(`nc localhost ${portOf(r)}`);
      expect(orch.startJob(res.body.id)).toMatchObject({
        env: {},
        deploy: { hosts: [{ readonlyRootfs: true, expose: [{ port: 1337, protocol: 'tcp' }] }] },
      });
      expect(r.expiresAt.getTime() - r.createdAt.getTime()).toBeLessThanOrEqual(3600_000 + 1000);
    });

    it('refuses: no team (403), unknown or unpublished challenge (404), no instance (400), bad id (400), guest (401)', async () => {
      const ch = await instanceChallenge();
      const loner = await actor(t, 'loner');
      await start(loner, ch.id).expect(403);
      await get(loner, ch.id).expect(403);
      await start(alice, '00000000-0000-4000-8000-000000000000').expect(404);
      const draft = await instanceChallenge({ state: 'DRAFT' });
      await start(alice, draft.id).expect(404);
      const plain = await seedChallenge(t);
      const r = await start(alice, plain.id).expect(400);
      expect(r.body.message).toMatch(/no instance/);
      await start(alice, 'nope').expect(400);
      await t.http().post(`/api/v1/challenges/${ch.id}/instance`).expect(401);
      expect(await t.prisma.instance.count()).toBe(0);
    });

    it('a second start of the same challenge is a 409 carrying the active instance', async () => {
      const ch = await instanceChallenge();
      const first = await start(alice, ch.id).expect(202);
      const dup = await start(alice, ch.id).expect(409);
      expect(dup.body.details.instance.id).toBe(first.body.id);
      // A teammate shares the team's slot.
      const bob = await actor(t, 'bob');
      await t
        .http()
        .post('/api/v1/teams/join')
        .set(bob.auth)
        .send({ inviteCode: alice.inviteCode })
        .expect(200);
      await start(bob, ch.id).expect(409);
    });

    it('enforces the per-team and the global limits with INSTANCE_LIMIT', async () => {
      const chs = await seedMany(4);
      await start(alice, chs[0]!.id).expect(202);
      await start(alice, chs[1]!.id).expect(202);
      const team = await start(alice, chs[2]!.id).expect(429);
      expect(team.body).toMatchObject({
        code: 'INSTANCE_LIMIT',
        details: { scope: 'team', limit: 2 },
      });

      const carol = await teamActor(t, 'carol');
      await start(carol, chs[0]!.id).expect(202);
      const global = await start(carol, chs[1]!.id).expect(429);
      expect(global.body).toMatchObject({
        code: 'INSTANCE_LIMIT',
        details: { scope: 'global', limit: 3 },
      });
    });

    it('limits hold under concurrent starts (the start lock serialises them)', async () => {
      const chs = await seedMany(5);
      const results = await Promise.all(chs.map((c) => start(alice, c.id)));
      const codes = results.map((r) => r.status).sort();
      expect(codes).toEqual([202, 202, 429, 429, 429]);
      expect(await t.prisma.instance.count({ where: { teamId: alice.teamId } })).toBe(2);
    });

    it('players cannot start outside the CTF window; admins can', async () => {
      await t.prisma.ctfConfig.create({
        data: { name: 'CTF', startsAt: new Date(Date.now() + 3600_000) },
      });
      const ch = await instanceChallenge();
      const r = await start(alice, ch.id).expect(403);
      expect(r.body.code).toBe('CTF_NOT_RUNNING');
      const admin = await actor(t, 'root', { role: 'ADMIN' });
      const team = await t.http().post('/api/v1/teams').set(admin.auth).send({ name: 'staff' });
      expect(team.status).toBe(201);
      await start(admin, ch.id).expect(202);
    });

    it('marks the instance FAILED when the queue rejects the job, freeing the slot', async () => {
      const ch = await instanceChallenge();
      const spy = jest.spyOn(queue, 'add').mockRejectedValueOnce(new Error('redis down'));
      await start(alice, ch.id).expect(500);
      spy.mockRestore();
      const failed = await t.prisma.instance.findFirstOrThrow({ where: { challengeId: ch.id } });
      expect(failed).toMatchObject({ status: 'FAILED', error: 'QUEUE_UNAVAILABLE' });
      expect(await stateEntry(failed.id)).toBeNull();
      await start(alice, ch.id).expect(202);
    });

    it('answers 409 while another start holds the lock for too long', async () => {
      const ch = await instanceChallenge();
      await t.redis.set('lock:instances:start', 'someone-else', 'PX', 10_000);
      const r = await start(alice, ch.id).expect(409);
      expect(r.body.message).toMatch(/busy/);
      expect(await t.prisma.instance.count()).toBe(0);
    });
  });

  describe('worker outcomes', () => {
    it('a failed start becomes FAILED with a sanitized error code, and the team can retry', async () => {
      orch.mode = 'fail';
      orch.failReason = 'NOT_READY: port 40007 did not accept connections at /var/lib/docker';
      const ch = await instanceChallenge();
      const res = await start(alice, ch.id).expect(202);
      const r = await eventually(async () =>
        (await row(res.body.id)).status === 'FAILED' ? row(res.body.id) : null,
      );
      expect(r.error).toBe('NOT_READY');
      expect(r.stoppedAt).not.toBeNull();
      expect(await stateEntry(res.body.id)).toBeNull();
      // No visible instance is a normal state: 204, empty body.
      expect((await get(alice, ch.id).expect(204)).text).toBe('');
      expect(events.at(-1)).toMatchObject({ status: 'FAILED', error: 'NOT_READY' });

      orch.mode = 'ok';
      const again = await start(alice, ch.id).expect(202);
      await running(again.body.id);
    });

    it('stop: STOPPING immediately, STOPPED once the worker confirms; a second stop is 404', async () => {
      const ch = await instanceChallenge();
      const res = await start(alice, ch.id).expect(202);
      await running(res.body.id);
      const s = await stop(alice, ch.id).expect(202);
      expect(s.body.status).toBe('STOPPING');
      const r = await eventually(async () =>
        (await row(res.body.id)).status === 'STOPPED' ? row(res.body.id) : null,
      );
      expect(r.stoppedAt).not.toBeNull();
      expect(orch.stopJobs(res.body.id).map((j) => j.data)).toEqual([
        { kind: 'stop', instanceId: res.body.id, reason: 'user' },
      ]);
      expect(await stateEntry(res.body.id)).toBeNull();
      await stop(alice, ch.id).expect(404);
      expect(events.map((e) => e.status)).toEqual(['STARTING', 'RUNNING', 'STOPPING', 'STOPPED']);
    });

    it('an expiry/orphan/gone event from the orchestrator stops the instance; garbage is ignored', async () => {
      const ch = await instanceChallenge();
      const a = await start(alice, ch.id).expect(202);
      await running(a.body.id);
      await t.redis.publish(INSTANCE_KEYS.expiredChannel, 'not json');
      await t.redis.publish(
        INSTANCE_KEYS.expiredChannel,
        JSON.stringify({ instanceId: 'x', reason: 'expired' }),
      );
      await t.redis.publish(
        INSTANCE_KEYS.expiredChannel,
        JSON.stringify({ instanceId: a.body.id, reason: 'expired' }),
      );
      const r = await eventually(async () =>
        (await row(a.body.id)).status === 'STOPPED' ? row(a.body.id) : null,
      );
      expect(r.error).toBeNull();
      expect(await stateEntry(a.body.id)).toBeNull();

      const b = await start(alice, ch.id).expect(202);
      await running(b.body.id);
      await t.redis.publish(
        INSTANCE_KEYS.expiredChannel,
        JSON.stringify({ instanceId: b.body.id, reason: 'gone' }),
      );
      expect(
        (
          await eventually(async () =>
            (await row(b.body.id)).status === 'STOPPED' ? row(b.body.id) : null,
          )
        ).error,
      ).toBe('GONE');
    });

    it('a start result arriving after a stop sends another stop (the container must not survive)', async () => {
      const ch = await instanceChallenge();
      const res = await start(alice, ch.id).expect(202);
      await running(res.body.id);
      await t.prisma.instance.update({ where: { id: res.body.id }, data: { status: 'STOPPED' } });
      await sync.onCompleted(
        `start-${res.body.id}`,
        JSON.stringify({
          ok: true,
          kind: 'start',
          instanceId: res.body.id,
          containers: [{ hostName: 'main', containerId: 'c' }],
          networks: ['n'],
          endpoints: [
            { hostName: 'main', port: 1, internalPort: 80, protocol: 'http', label: 'Web' },
          ],
        }),
      );
      await eventually(async () => orch.jobs.find((j) => j.id === `stop-${res.body.id}-late`));
      // Replays of a result that was already applied are no-ops.
      await t.prisma.instance.update({ where: { id: res.body.id }, data: { status: 'RUNNING' } });
      const before = orch.jobs.length;
      await sync.onCompleted(`start-${res.body.id}`, {
        ok: true,
        kind: 'start',
        instanceId: res.body.id,
        containers: [{ hostName: 'main', containerId: 'c' }],
        networks: ['n'],
        endpoints: [],
      });
      await sync.onCompleted('weird-id', {});
      await new Promise((r) => setTimeout(r, 200));
      expect(orch.jobs.length).toBe(before);
    });

    it('a stop that ultimately fails drops the state entry so reconciliation reaps the container', async () => {
      const ch = await instanceChallenge();
      const res = await start(alice, ch.id).expect(202);
      await running(res.body.id);
      await sync.onFailed(`stop-${res.body.id}`, 'docker unreachable');
      expect(await stateEntry(res.body.id)).toBeNull();
      await sync.onFailed('garbage', 'x');
    });
  });

  describe('sweep', () => {
    it('fails starts the orchestrator never picked up (start timeout) and enqueues a cleanup stop', async () => {
      await orch.pause();
      const ch = await instanceChallenge();
      const res = await start(alice, ch.id).expect(202);
      // updatedAt is @updatedAt: set it with raw SQL so Prisma does not overwrite it.
      await t.prisma
        .$executeRaw`UPDATE "Instance" SET "updatedAt" = now() - interval '5 minutes' WHERE id = ${res.body.id}::uuid`;
      await sync.sweep();
      const r = await row(res.body.id);
      expect(r).toMatchObject({ status: 'FAILED', error: 'START_TIMEOUT' });
      expect(await queue.getJob(`start-${res.body.id}`)).toBeUndefined();
      expect(await queue.getJob(`stop-${res.body.id}-timeout`)).toBeDefined();
      orch.resume();
    });

    it('catches up on a completed job whose event was missed', async () => {
      const ch = await instanceChallenge();
      const res = await start(alice, ch.id).expect(202);
      const r = await running(res.body.id);
      // Simulate the API missing the event: back to STARTING, aged past the timeout.
      await t.prisma
        .$executeRaw`UPDATE "Instance" SET status = 'STARTING', "updatedAt" = now() - interval '5 minutes' WHERE id = ${res.body.id}::uuid`;
      await Promise.all([sync.sweep(), sync.sweep()]);
      const after = await row(res.body.id);
      expect(after.status).toBe('RUNNING');
      expect(portOf(after)).toBe(portOf(r));
    });

    it('applies a failed start job found by the sweep', async () => {
      orch.mode = 'fail';
      orch.failReason = 'boom with no code';
      const ch = await instanceChallenge();
      const res = await start(alice, ch.id).expect(202);
      await eventually(async () => (await row(res.body.id)).status === 'FAILED');
      await t.prisma
        .$executeRaw`UPDATE "Instance" SET status = 'STARTING', error = NULL, "updatedAt" = now() - interval '5 minutes' WHERE id = ${res.body.id}::uuid`;
      await sync.sweep();
      expect(await row(res.body.id)).toMatchObject({ status: 'FAILED', error: 'START_FAILED' });
    });
  });

  describe('extend and restart', () => {
    it('extend is allowed only near expiry, updates DB and state hash, and is capped by the max lifetime', async () => {
      const ch = await instanceChallenge({ instanceTtlSec: 1800 });
      const res = await start(alice, ch.id).expect(202);
      await running(res.body.id);
      const ext = (a: Actor) =>
        t.http().post(`/api/v1/challenges/${ch.id}/instance/extend`).set(a.auth);
      expect((await ext(alice).expect(409)).body.message).toMatch(/10 minutes/);

      const soon = new Date(Date.now() + 5 * 60_000);
      await t.prisma.instance.update({ where: { id: res.body.id }, data: { expiresAt: soon } });
      const e1 = await ext(alice).expect(200);
      // soon + 30 min is ~35 min after creation, inside the 60 min lifetime: granted in full.
      expect(new Date(e1.body.expiresAt).getTime()).toBe(soon.getTime() + 1800_000);
      expect((await stateEntry(res.body.id))!.e).toBe(soon.getTime() + 1800_000);

      // 55 min old with 2 min left: the extension is clipped to createdAt + MAX_TTL, then refused.
      const created = new Date(Date.now() - 55 * 60_000);
      await t.prisma.instance.update({
        where: { id: res.body.id },
        data: { createdAt: created, expiresAt: new Date(Date.now() + 2 * 60_000) },
      });
      const e2 = await ext(alice).expect(200);
      expect(new Date(e2.body.expiresAt).getTime()).toBe(created.getTime() + 3600_000);
      expect((await ext(alice).expect(409)).body.message).toMatch(/Maximum/);
    });

    it('extend needs a RUNNING instance', async () => {
      await orch.pause();
      const ch = await instanceChallenge();
      await start(alice, ch.id).expect(202);
      await t
        .http()
        .post(`/api/v1/challenges/${ch.id}/instance/extend`)
        .set(alice.auth)
        .expect(404);
      orch.resume();
    });

    it('restart stops the current instance and starts a fresh one; restart with none just starts', async () => {
      const ch = await instanceChallenge();
      const first = await start(alice, ch.id).expect(202);
      await running(first.body.id);
      const re = await t
        .http()
        .post(`/api/v1/challenges/${ch.id}/instance/restart`)
        .set(alice.auth)
        .expect(202);
      expect(re.body.id).not.toBe(first.body.id);
      expect(
        orch.stopJobs(first.body.id).length +
          ((await queue.getJob(`stop-${first.body.id}`)) ? 1 : 0),
      ).toBeGreaterThan(0);
      expect((await row(first.body.id)).status).toMatch(/STOPPING|STOPPED/);
      await running(re.body.id);

      const other = await instanceChallenge();
      const fresh = await t
        .http()
        .post(`/api/v1/challenges/${other.id}/instance/restart`)
        .set(alice.auth)
        .expect(202);
      expect(fresh.body.status).toBe('STARTING');
    });
  });

  describe('admin', () => {
    it('lists instances with filters and kills an active one (audited); players are refused', async () => {
      const admin = await actor(t, 'root', { role: 'ADMIN' });
      const carol = await teamActor(t, 'carol');
      const ch = await instanceChallenge();
      const a = await start(alice, ch.id).expect(202);
      await start(carol, ch.id).expect(202);
      await running(a.body.id);

      await t.http().get('/api/v1/admin/instances').set(alice.auth).expect(403);
      const all = (await t.http().get('/api/v1/admin/instances').set(admin.auth).expect(200)).body;
      expect(all.total).toBe(2);
      expect(all.items[0]).toHaveProperty('team.name');
      expect(all.items[0]).toHaveProperty('startedBy.username');
      const mine = (
        await t
          .http()
          .get(`/api/v1/admin/instances?teamId=${alice.teamId}&active=true`)
          .set(admin.auth)
          .expect(200)
      ).body;
      expect(mine.items.map((i: { id: string }) => i.id)).toEqual([a.body.id]);
      const byStatus = (
        await t
          .http()
          .get(`/api/v1/admin/instances?status=RUNNING&challengeId=${ch.id}`)
          .set(admin.auth)
          .expect(200)
      ).body;
      expect(byStatus.items.every((i: { status: string }) => i.status === 'RUNNING')).toBe(true);
      await t.http().get('/api/v1/admin/instances?status=BOGUS').set(admin.auth).expect(400);

      await t.http().delete(`/api/v1/admin/instances/${a.body.id}`).set(alice.auth).expect(403);
      const k = await t
        .http()
        .delete(`/api/v1/admin/instances/${a.body.id}`)
        .set(admin.auth)
        .expect(202);
      expect(k.body.status).toBe('STOPPING');
      await eventually(async () =>
        orch.stopJobs(a.body.id).find((j) => j.data.kind === 'stop' && j.data.reason === 'admin'),
      );
      expect(
        await t.prisma.auditLog.count({ where: { action: 'INSTANCE_KILL', targetId: a.body.id } }),
      ).toBe(1);
      await eventually(async () => (await row(a.body.id)).status === 'STOPPED');
      await t.http().delete(`/api/v1/admin/instances/${a.body.id}`).set(admin.auth).expect(409);
      await t
        .http()
        .delete('/api/v1/admin/instances/00000000-0000-4000-8000-000000000000')
        .set(admin.auth)
        .expect(404);
    });
  });

  describe('flag sharing (P5.8)', () => {
    it("submitting team A's injected flag as team B is 'incorrect' and raises an alert admins can resolve", async () => {
      const admin = await actor(t, 'root', { role: 'ADMIN' });
      const bob = await teamActor(t, 'bob');
      const ch = await instanceChallenge({ flagType: 'DYNAMIC' });
      const a = await start(alice, ch.id).expect(202);
      await running(a.body.id);
      const aliceFlag = orch.startJob(a.body.id)!.env.FLAG!;

      const submit = (who: Actor, flag: string) =>
        t.http().post(`/api/v1/challenges/${ch.id}/submit`).set(who.auth).send({ flag });
      expect((await submit(bob, aliceFlag).expect(200)).body).toEqual({
        correct: false,
        alreadySolved: false,
      });

      const list = (q = '') => t.http().get(`/api/v1/admin/flag-share-alerts${q}`).set(admin.auth);
      await t.http().get('/api/v1/admin/flag-share-alerts').set(bob.auth).expect(403);
      const open = (await list('?resolved=false').expect(200)).body;
      expect(open.total).toBe(1);
      expect(open.items[0]).toMatchObject({
        challenge: { id: ch.id, title: ch.title },
        ownerTeam: { id: alice.teamId, name: 'alice-team' },
        submitterTeam: { id: bob.teamId, name: 'bob-team' },
        submitter: { username: 'bob', avatarUrl: null },
        resolvedAt: null,
      });
      expect(JSON.stringify(open.items[0])).not.toContain(aliceFlag);
      const alertId = open.items[0].id as string;
      expect((await list(`?challengeId=${ch.id}`).expect(200)).body.total).toBe(1);

      const resolved = await t
        .http()
        .post(`/api/v1/admin/flag-share-alerts/${alertId}/resolve`)
        .set(admin.auth)
        .expect(200);
      expect(resolved.body.resolvedAt).not.toBeNull();
      expect((await list('?resolved=false')).body.total).toBe(0);
      expect((await list('?resolved=true')).body.total).toBe(1);
      expect(
        await t.prisma.auditLog.count({
          where: { action: 'FLAG_SHARE_RESOLVE', targetId: alertId },
        }),
      ).toBe(1);
      await t
        .http()
        .post(`/api/v1/admin/flag-share-alerts/${alertId}/resolve`)
        .set(admin.auth)
        .expect(409);
      await t
        .http()
        .post('/api/v1/admin/flag-share-alerts/00000000-0000-4000-8000-000000000000/resolve')
        .set(admin.auth)
        .expect(404);

      // The owner's own flag is still accepted.
      expect((await submit(alice, aliceFlag)).body.correct).toBe(true);
    });
  });

  describe('helpers', () => {
    it('parseJobId and publicError', () => {
      const id = '0b2c8f4e-1a2b-4c3d-8e9f-0123456789ab';
      expect(parseJobId(`start-${id}`)).toEqual({ kind: 'start', instanceId: id });
      expect(parseJobId(`stop-${id}-late`)).toEqual({ kind: 'stop', instanceId: id });
      expect(parseJobId(`stop:${id}`)).toBeNull();
      expect(publicError('NO_FREE_PORT: exhausted')).toBe('NO_FREE_PORT');
      expect(publicError('Error: ENOENT /etc/passwd')).toBe('START_FAILED');
      expect(publicError(undefined)).toBe('START_FAILED');
    });

    it('withLock serialises holders, never releases a lock it lost, and times out', async () => {
      const order: string[] = [];
      await Promise.all([
        withLock(t.redis, 'lock:test', async () => {
          order.push('a1');
          await new Promise((r) => setTimeout(r, 100));
          order.push('a2');
        }),
        new Promise((r) => setTimeout(r, 10)).then(() =>
          withLock(t.redis, 'lock:test', async () => void order.push('b')),
        ),
      ]);
      expect(order).toEqual(['a1', 'a2', 'b']);

      // TTL lapses mid-run and someone else takes the lock: our release must not delete theirs.
      await withLock(
        t.redis,
        'lock:test',
        async () => {
          await t.redis.set('lock:test', 'other');
        },
        { ttlMs: 1000 },
      );
      expect(await t.redis.get('lock:test')).toBe('other');
      await expect(
        withLock(t.redis, 'lock:test', async () => 1, { waitMs: 100 }),
      ).rejects.toBeInstanceOf(LockBusyError);
    });
  });
});
