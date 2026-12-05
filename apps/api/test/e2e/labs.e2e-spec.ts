import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  CHECKER_TEAM_ID,
  type CheckJob,
  checkJobId,
  type DeploySpec,
  SANDBOX_KEY,
} from '@flaghub/shared';
import type { Queue } from 'bullmq';
import { ChecksService } from '../../src/challenges/checks.service';
import { FlagService } from '../../src/challenges/flag.service';
import { CHECK_QUEUE } from '../../src/orchestrator/orchestrator-rpc.service';
import { createTestApp, type TestApp } from '../helpers/app';
import { category, challengePayload, seedChallenge } from '../helpers/challenges';
import { eventually, FakeOrchestrator } from '../helpers/fake-orchestrator';
import { actor, type Actor, teamActor } from '../helpers/users';

const LAB: DeploySpec = {
  kind: 'lab',
  security: 'strict',
  attackbox: true,
  networks: [{ name: 'dmz' }, { name: 'internal' }],
  hosts: [
    {
      name: 'web',
      image: 'flaghub/chal-lab-test-web',
      networks: ['dmz', 'internal'],
      entry: true,
      expose: [{ port: 80, protocol: 'http', label: 'Portal' }],
    },
    { name: 'db', image: 'flaghub/chal-lab-test-db', networks: ['internal'] },
    {
      name: 'admin',
      image: 'flaghub/chal-lab-test-admin',
      networks: ['internal'],
      security: 'machine',
    },
  ],
};
const LAB_FLAGS = [
  { name: 'web', type: 'DYNAMIC' as const, envVar: 'FLAG_WEB' },
  { name: 'db', type: 'DYNAMIC' as const, envVar: 'FLAG_DB' },
  { name: 'admin', type: 'STATIC' as const, value: 'FLAG{l4b_r00t}' },
];

describe('Labs, deployments and checks (e2e)', () => {
  let t: TestApp;
  let orch: FakeOrchestrator;
  let challengesDir: string;

  beforeAll(async () => {
    challengesDir = mkdtempSync(join(tmpdir(), 'fh-chal-'));
    t = await createTestApp({
      INSTANCE_MAX_CONTAINERS_GLOBAL: '4',
      CHALLENGES_DIR: challengesDir,
      CHECKER_TIMEOUT: '60',
    });
    orch = new FakeOrchestrator();
  });
  beforeEach(async () => {
    await t.reset();
    orch.reset();
  });
  afterAll(async () => {
    await orch.close();
    await t.close();
  });

  const running = (id: string) =>
    eventually(async () => {
      const r = await t.prisma.instance.findUniqueOrThrow({
        where: { id },
        include: { containers: true },
      });
      return r.status === 'RUNNING' ? r : null;
    });

  describe('lab instances', () => {
    it('starts every host with every dynamic flag; players get endpoints and host names only', async () => {
      const alice = await teamActor(t, 'alice');
      const ch = await seedChallenge(t, { flags: LAB_FLAGS, deploy: LAB });
      expect(ch).toMatchObject({ deployKind: 'LAB', security: 'MACHINE', attackboxEnabled: true });

      const res = await t
        .http()
        .post(`/api/v1/challenges/${ch.id}/instance`)
        .set(alice.auth)
        .expect(202);
      expect(res.body).toMatchObject({ kind: 'LAB', status: 'STARTING', endpoints: [] });
      const row = await running(res.body.id);
      expect(row.kind).toBe('LAB');
      expect(row.containers.map((c) => c.hostName).sort()).toEqual(['admin', 'db', 'web']);
      expect(row.networks).toHaveLength(2);

      const job = orch.startJob(res.body.id)!;
      const flags = t.app.get(FlagService);
      expect(job.env).toEqual({
        FLAG_WEB: flags.dynamicFlag(ch, 'web', alice.teamId),
        FLAG_DB: flags.dynamicFlag(ch, 'db', alice.teamId),
      });
      expect(job.deploy.hosts.map((h) => [h.name, h.security, h.entry])).toEqual([
        ['web', 'strict', true],
        ['db', 'strict', false],
        ['admin', 'machine', false],
      ]);

      const view = (
        await t.http().get(`/api/v1/challenges/${ch.id}/instance`).set(alice.auth).expect(200)
      ).body;
      expect(view.endpoints).toEqual([
        expect.objectContaining({
          hostName: 'web',
          host: 'localhost',
          protocol: 'http',
          label: 'Portal',
          connection: `http://localhost:${view.port}`,
        }),
      ]);
      expect(view.hosts).toEqual([
        { name: 'web', entry: true, exposed: true },
        { name: 'db', entry: false, exposed: false },
        { name: 'admin', entry: false, exposed: false },
      ]);
      expect(JSON.stringify(view)).not.toMatch(/internalPort|flaghub\/chal|ctr-/);

      // Lab flags: two dynamic, one static.
      const submit = (flag: string) =>
        t.http().post(`/api/v1/challenges/${ch.id}/submit`).set(alice.auth).send({ flag });
      await submit(job.env.FLAG_WEB!).expect(200);
      await submit(job.env.FLAG_DB!).expect(200);
      expect((await submit('FLAG{l4b_r00t}')).body).toMatchObject({
        flagName: 'admin',
        challengeCompleted: true,
      });

      // The admin view lists every container.
      const admin = await actor(t, 'root', { role: 'ADMIN' });
      const list = (await t.http().get('/api/v1/admin/instances').set(admin.auth).expect(200)).body;
      expect(list.items[0].containers).toHaveLength(3);
      expect(list.items[0].containerId).toBe(list.items[0].containers[0].containerId);
    });

    it('refuses a start that would exceed INSTANCE_MAX_CONTAINERS_GLOBAL (a lab counts each host)', async () => {
      const alice = await teamActor(t, 'alice');
      const bob = await teamActor(t, 'bob');
      const lab = await seedChallenge(t, { flags: LAB_FLAGS, deploy: LAB });
      const single = await seedChallenge(t, {
        instanceType: 'HTTP',
        imageName: 'flaghub/chal-one:latest',
        internalPort: 80,
      });
      await t.http().post(`/api/v1/challenges/${lab.id}/instance`).set(alice.auth).expect(202);
      await t.http().post(`/api/v1/challenges/${single.id}/instance`).set(bob.auth).expect(202);
      // 3 + 1 = 4 containers: a second lab (3 more) does not fit.
      const lab2 = await seedChallenge(t, { flags: LAB_FLAGS, deploy: LAB });
      const res = await t
        .http()
        .post(`/api/v1/challenges/${lab2.id}/instance`)
        .set(bob.auth)
        .expect(429);
      expect(res.body).toMatchObject({
        code: 'INSTANCE_LIMIT',
        details: { scope: 'containers', limit: 4 },
      });
    });
  });

  describe('PUT /author/challenges/:id/deploy', () => {
    let author: Actor;
    let catId: string;
    beforeEach(async () => {
      author = await actor(t, 'author', { role: 'AUTHOR' });
      catId = (await category(t)).id;
    });
    const create = (over: Record<string, unknown> = {}) =>
      t
        .http()
        .post('/api/v1/author/challenges')
        .set(author.auth)
        .send(challengePayload(catId, over))
        .expect(201);

    it('checks every image with the orchestrator, stores the normalized spec, keeps v1 fields coherent', async () => {
      const ch = (await create()).body;
      const url = `/api/v1/author/challenges/${ch.id}/deploy`;
      orch.images.add('flaghub/chal-lab-test-web:latest');
      orch.images.add('flaghub/chal-lab-test-db:latest');
      const missing = await t.http().put(url).set(author.auth).send(LAB).expect(400);
      expect(missing.body.details).toEqual([
        { path: ['hosts', '2', 'image'], message: expect.stringContaining('chal-lab-test-admin') },
      ]);
      orch.images.add('flaghub/chal-lab-test-admin:latest');
      const ok = await t.http().put(url).set(author.auth).send(LAB).expect(200);
      expect(ok.body).toMatchObject({
        deployKind: 'LAB',
        security: 'MACHINE',
        attackboxEnabled: true,
        instanceType: 'HTTP',
        imageName: null,
        deploy: { kind: 'lab', networks: ['dmz', 'internal'], attackboxNetworks: ['dmz'] },
      });
      // The v1 instance fields cannot describe a lab any more.
      await t
        .http()
        .patch(`/api/v1/author/challenges/${ch.id}`)
        .set(author.auth)
        .send({ internalPort: 8080 })
        .expect(400);
      expect(await t.prisma.auditLog.count({ where: { action: 'CHALLENGE_DEPLOY' } })).toBe(1);

      // Invalid specs are refused before asking the orchestrator.
      const before = orch.jobs.length;
      await t
        .http()
        .put(url)
        .set(author.auth)
        .send({ ...LAB, hosts: [LAB.hosts![0]!] })
        .expect(400);
      await t
        .http()
        .put(url)
        .set(author.auth)
        .send({ kind: 'single', hosts: [{ name: 'x', image: 'alpine' }] })
        .expect(400);
      await t
        .http()
        .put(url)
        .set(author.auth)
        .send({ ...LAB, privileged: true })
        .expect(400);
      expect(orch.jobs.length).toBe(before);

      // Back to no deployment is fine for a static flag; a dynamic flag would forbid it.
      await t.http().put(url).set(author.auth).send({ kind: 'none' }).expect(200);
      const dyn = (
        await create({
          flagType: 'DYNAMIC',
          flag: undefined,
          instanceType: 'HTTP',
          imageName: 'flaghub/chal-a:latest',
          internalPort: 80,
        })
      ).body;
      await t
        .http()
        .put(`/api/v1/author/challenges/${dyn.id}/deploy`)
        .set(author.auth)
        .send({ kind: 'none' })
        .expect(400);
    });

    it('answers 503 when the orchestrator does not answer, and lists images for the picker', async () => {
      const ch = (await create()).body;
      orch.images.add('flaghub/chal-b:latest');
      expect(
        (await t.http().get('/api/v1/author/images').set(author.auth).expect(200)).body,
      ).toEqual(['flaghub/chal-b:latest']);
      orch.answerRpc = false;
      const res = await t
        .http()
        .put(`/api/v1/author/challenges/${ch.id}/deploy`)
        .set(author.auth)
        .send({
          kind: 'single',
          hosts: [
            { name: 'main', image: 'flaghub/chal-b', expose: [{ port: 80, protocol: 'http' }] },
          ],
        })
        .expect(503);
      expect(res.body.code).toBe('ORCHESTRATOR_UNAVAILABLE');
      const player = await actor(t, 'player');
      await t.http().get('/api/v1/author/images').set(player.auth).expect(403);
    }, 20_000);
  });

  describe('solvability checks', () => {
    it('enqueues the solver with the checker flags, then validates the output against every flag', async () => {
      const author = await actor(t, 'author', { role: 'AUTHOR' });
      const ch = await seedChallenge(t, {
        flags: LAB_FLAGS,
        deploy: LAB,
        authorId: author.user.id,
        state: 'DRAFT',
      });
      const url = `/api/v1/author/challenges/${ch.id}/check`;
      await t.http().post(url).set(author.auth).expect(400); // no solve.py yet
      mkdirSync(join(challengesDir, ch.slug), { recursive: true });
      writeFileSync(join(challengesDir, ch.slug, 'solve.py'), 'print("pwned")\n');
      expect(
        (await t.http().get(`/api/v1/author/challenges/${ch.id}`).set(author.auth)).body.hasChecker,
      ).toBe(true);

      const { checkId } = (await t.http().post(url).set(author.auth).expect(202)).body;
      await t.http().post(url).set(author.auth).expect(409); // one at a time
      const job = (await t.app.get<Queue>(CHECK_QUEUE).getJob(checkJobId(checkId)))!
        .data as CheckJob;
      const flags = t.app.get(FlagService);
      expect(job).toMatchObject({
        kind: 'check',
        checkId,
        challengeId: ch.id,
        slug: ch.slug,
        timeoutSec: 60,
      });
      expect(Buffer.from(job.solver, 'base64').toString()).toBe('print("pwned")\n');
      expect(job.expected).toEqual({
        web: flags.dynamicFlag(ch, 'web', CHECKER_TEAM_ID),
        db: flags.dynamicFlag(ch, 'db', CHECKER_TEAM_ID),
      });
      expect(job.env).toEqual({
        FLAG_WEB: flags.dynamicFlag(ch, 'web', CHECKER_TEAM_ID),
        FLAG_DB: flags.dynamicFlag(ch, 'db', CHECKER_TEAM_ID),
      });

      const checks = t.app.get(ChecksService);
      // Output missing the static flag → FAILED, with a note naming it.
      await checks.onCompleted(checkJobId(checkId), {
        ok: true,
        kind: 'check',
        checkId,
        status: 'PASSED',
        exitCode: 0,
        output: `${job.env.FLAG_WEB}\n${job.env.FLAG_DB}\n`,
        durationMs: 1234,
      });
      const failed = (
        await t.http().get(`/api/v1/author/challenges/${ch.id}/checks`).set(author.auth).expect(200)
      ).body;
      expect(failed[0]).toMatchObject({
        id: checkId,
        status: 'FAILED',
        exitCode: 0,
        durationMs: 1234,
      });
      expect(failed[0].output).toContain('flags not found in the output: admin');

      // A second run printing every flag passes; replays of the first result change nothing.
      const second = (await t.http().post(url).set(author.auth).expect(202)).body.checkId;
      await checks.onCompleted(checkJobId(second), {
        ok: true,
        kind: 'check',
        checkId: second,
        status: 'PASSED',
        exitCode: 0,
        output: `got ${job.env.FLAG_WEB} then ${job.env.FLAG_DB} and FLAG{l4b_r00t}`,
        durationMs: 10,
      });
      await checks.onFailed(checkJobId(checkId), 'late');
      const list = (
        await t.http().get(`/api/v1/author/challenges/${ch.id}/checks`).set(author.auth)
      ).body;
      expect(list.map((c: { status: string }) => c.status)).toEqual(['PASSED', 'FAILED']);
      await checks.onCompleted('garbage', {});
    });

    it('publishing warns without a passing check (never blocks)', async () => {
      const admin = await actor(t, 'root', { role: 'ADMIN' });
      const ch = await seedChallenge(t, { flags: LAB_FLAGS, deploy: LAB, state: 'REVIEW' });
      const publish = () =>
        t
          .http()
          .post(`/api/v1/admin/challenges/${ch.id}/state`)
          .set(admin.auth)
          .send({ state: 'PUBLISHED' });
      expect((await publish().expect(200)).body).toMatchObject({
        state: 'PUBLISHED',
        warnings: ['NO_CHECK'],
      });
      await t.prisma.challenge.update({ where: { id: ch.id }, data: { state: 'REVIEW' } });
      await t.prisma.challengeCheck.create({ data: { challengeId: ch.id, status: 'FAILED' } });
      expect((await publish().expect(200)).body.warnings).toEqual(['LAST_CHECK_FAILED']);
      await t.prisma.challenge.update({ where: { id: ch.id }, data: { state: 'REVIEW' } });
      await t.prisma.challengeCheck.create({ data: { challengeId: ch.id, status: 'PASSED' } });
      expect((await publish().expect(200)).body).not.toHaveProperty('warnings');
      // v1 challenges without deployment never warn.
      const plain = await seedChallenge(t, { state: 'REVIEW' });
      const res = await t
        .http()
        .post(`/api/v1/admin/challenges/${plain.id}/state`)
        .set(admin.auth)
        .send({ state: 'PUBLISHED' });
      expect(res.body).not.toHaveProperty('warnings');
    });

    it('stale RUNNING checks become ERROR on the sweep', async () => {
      const ch = await seedChallenge(t, { flags: LAB_FLAGS, deploy: LAB });
      const c = await t.prisma.challengeCheck.create({
        data: { challengeId: ch.id, status: 'RUNNING', createdAt: new Date(Date.now() - 3600_000) },
      });
      await t.app.get(ChecksService).sweep();
      expect(
        await t.prisma.challengeCheck.findUniqueOrThrow({ where: { id: c.id } }),
      ).toMatchObject({
        status: 'ERROR',
        output: 'CHECK_TIMEOUT',
      });
    });
  });

  it('GET /meta is public and reports the sandbox written by the orchestrator', async () => {
    expect((await t.http().get('/api/v1/meta').expect(200)).body).toEqual({
      sandbox: null,
      attackbox: { enabled: true },
    });
    await t.redis.set(
      SANDBOX_KEY,
      JSON.stringify({ runtime: 'runc', degraded: true, checkedAt: new Date().toISOString() }),
    );
    expect((await t.http().get('/api/v1/meta').expect(200)).body.sandbox).toEqual({
      runtime: 'runc',
      degraded: true,
    });
  });

  it('a machine profile never reaches players without an admin: authors cannot change published challenges', async () => {
    const author = await actor(t, 'author', { role: 'AUTHOR' });
    const ch = await seedChallenge(t, { authorId: author.user.id, state: 'PUBLISHED' });
    const machine = {
      kind: 'single',
      security: 'machine',
      hosts: [{ name: 'box', image: 'flaghub/chal-x', expose: [{ port: 22, protocol: 'ssh' }] }],
    };
    await t
      .http()
      .put(`/api/v1/author/challenges/${ch.id}/deploy`)
      .set(author.auth)
      .send(machine)
      .expect(403);
    // Publishing is an admin route.
    await t
      .http()
      .post(`/api/v1/admin/challenges/${ch.id}/state`)
      .set(author.auth)
      .send({ state: 'PUBLISHED' })
      .expect(403);
  });
});
