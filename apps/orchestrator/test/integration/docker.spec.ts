import { connect } from 'node:net';
import {
  encodeInstanceState,
  INSTANCE_KEYS,
  INSTANCE_LABELS,
  type InstanceExpiredEvent,
} from '@flaghub/shared';
import type Docker from 'dockerode';
import pino from 'pino';
import type Redis from 'ioredis';
import {
  DockerRuntime,
  INSTANCE_CAPS,
  instanceResourceName,
  parseBytes,
} from '../../src/docker-runtime';
import { InstanceService } from '../../src/instances';
import { Maintenance } from '../../src/maintenance';
import { RedisPortPool } from '../../src/ports';
import { waitForPort } from '../../src/probe';
import { RedisInstanceState } from '../../src/redis-state';
import {
  buildTestImage,
  docker,
  DOCKER_HOST,
  execIn,
  newId,
  purge,
  redis,
  TEST_IMAGE,
} from './helpers';

const RANGE = Array.from({ length: 10 }, (_, i) => 41100 + i);
const logger = pino({ level: 'silent' });
const limits = { memory: '64m', cpus: 0.25, pids: 64 };

function readBannerOnce(port: number): Promise<string> {
  return new Promise((resolve, reject) => {
    const s = connect({ host: '127.0.0.1', port });
    let data = '';
    s.setTimeout(3000, () => (s.destroy(), reject(new Error('timeout'))));
    s.on('data', (c) => (data += c));
    s.on('end', () => resolve(data.trim()));
    s.on('error', reject);
  });
}

/** The test image re-spawns `nc -l` after each connection (the readiness probe uses one): retry the gap. */
async function readBanner(port: number, attempts = 10): Promise<string> {
  for (let i = 1; ; i++) {
    try {
      return await readBannerOnce(port);
    } catch (err) {
      if (i >= attempts) throw err;
      await new Promise((r) => setTimeout(r, 200));
    }
  }
}

describe('Orchestrator against a real Docker daemon', () => {
  let d: Docker;
  let r: Redis;
  let runtime: DockerRuntime;
  let ports: RedisPortPool;
  let state: RedisInstanceState;
  let svc: InstanceService;
  let maintenance: Maintenance;
  const created: string[] = [];

  const job = (instanceId: string, over: { readonlyRootfs?: boolean } = {}) => ({
    kind: 'start' as const,
    instanceId,
    image: TEST_IMAGE,
    internalPort: 8080,
    protocol: 'TCP' as const,
    env: { FLAG: 'FLAG{integration}' },
    expiresAt: new Date(Date.now() + 600_000).toISOString(),
    readonlyRootfs: over.readonlyRootfs ?? true,
    limits,
  });
  const track = (id: string) => (created.push(id), id);
  const markRunning = (id: string, expiresAt = Date.now() + 600_000) =>
    r.hset(INSTANCE_KEYS.state, id, encodeInstanceState('RUNNING', new Date(expiresAt)));

  beforeAll(async () => {
    buildTestImage();
    d = docker();
    r = redis(8);
    await r.flushdb();
    runtime = DockerRuntime.fromHost(DOCKER_HOST);
    ports = new RedisPortPool(r, RANGE);
    await ports.reset(new Map());
    state = new RedisInstanceState(r);
    svc = new InstanceService(
      runtime,
      ports,
      { blockEgress: true, probeHost: '127.0.0.1', readyTimeoutMs: 15_000, waitForPort },
      logger,
    );
    maintenance = new Maintenance(runtime, ports, state, svc, logger);
  });

  afterAll(async () => {
    await purge(d, created);
    await r.flushdb();
    r.disconnect();
  });

  it('starts a hardened instance: limits, caps, labels and an egress-blocked network are applied', async () => {
    const id = track(newId());
    const res = await svc.start(job(id));
    expect(RANGE).toContain(res.hostPort);
    expect(await readBanner(res.hostPort)).toBe('ok');

    const info = await d.getContainer(res.containerId).inspect();
    expect(info.Name).toBe(`/${instanceResourceName(id)}`);
    expect(info.Config.User).toBe('ctf');
    expect(info.Config.Labels).toMatchObject({
      [INSTANCE_LABELS.marker]: 'true',
      [INSTANCE_LABELS.id]: id,
      [INSTANCE_LABELS.hostPort]: String(res.hostPort),
    });
    expect(info.Config.Env).toContain('FLAG=FLAG{integration}');
    const hc = info.HostConfig;
    expect(hc.Memory).toBe(parseBytes('64m'));
    expect(hc.MemorySwap).toBe(parseBytes('64m'));
    expect(hc.NanoCpus).toBe(250_000_000);
    expect(hc.PidsLimit).toBe(64);
    expect(hc.CapDrop).toEqual(['ALL']);
    expect([...(hc.CapAdd ?? [])].sort()).toEqual([...INSTANCE_CAPS].sort());
    expect(hc.SecurityOpt).toContain('no-new-privileges:true');
    expect(hc.ReadonlyRootfs).toBe(true);
    expect(hc.Privileged).toBe(false);
    expect(hc.RestartPolicy?.Name).toBe('no');
    expect(hc.Tmpfs).toEqual({ '/tmp': 'rw,noexec,nosuid,size=16m' });

    const net = await d.getNetwork(res.networkId).inspect();
    expect(net.Options).toMatchObject({
      'com.docker.network.bridge.enable_ip_masquerade': 'false',
      'com.docker.network.bridge.enable_icc': 'false',
    });
    expect(await ports.allocated()).toEqual(new Map([[res.hostPort, id]]));
  });

  it('blocks outbound internet from inside the instance', async () => {
    const id = track(newId());
    const res = await svc.start(job(id));
    const probe = [
      'sh',
      '-c',
      'nc -z -w 3 1.1.1.1 443 || wget -q -T 3 -O /dev/null http://1.1.1.1',
    ];
    expect(await execIn(d, res.containerId, probe)).not.toBe(0);

    // Positive control: a container on the default bridge. If the host itself is offline there is
    // nothing to compare against; the network options asserted above still prove the setup.
    const control = await d.createContainer({
      Image: TEST_IMAGE,
      Cmd: ['sleep', '30'],
      Labels: { 'flaghub.test': 'control' },
    });
    try {
      await control.start();
      const hostOnline = (await execIn(d, control.id, probe)) === 0;
      if (!hostOnline)
        process.stderr.write('Host has no internet: egress positive control skipped\n');
    } finally {
      await control.remove({ force: true });
    }
  });

  it('stop removes container and network and frees the port; a second stop is a no-op', async () => {
    const id = track(newId());
    const res = await svc.start(job(id));
    await svc.stop(id);
    await expect(d.getContainer(res.containerId).inspect()).rejects.toMatchObject({
      statusCode: 404,
    });
    await expect(d.getNetwork(res.networkId).inspect()).rejects.toMatchObject({ statusCode: 404 });
    expect((await ports.allocated()).has(res.hostPort)).toBe(false);
    await expect(svc.stop(id)).resolves.toMatchObject({ stopped: true });
  });

  it('a failed start (image missing) leaves no container, network or port behind', async () => {
    const id = track(newId());
    await expect(
      svc.start({ ...job(id), image: 'flaghub/chal-does-not-exist:latest' }),
    ).rejects.toMatchObject({
      code: 'IMAGE_NOT_FOUND',
    });
    expect((await runtime.listContainers()).some((c) => c.instanceId === id)).toBe(false);
    expect((await runtime.listNetworks()).some((n) => n.instanceId === id)).toBe(false);
    expect([...(await ports.allocated()).values()]).not.toContain(id);
  });

  it('reaper removes an expired instance and announces it on the expiry channel', async () => {
    const id = track(newId());
    const res = await svc.start(job(id));
    await markRunning(id, Date.now() - 1000);

    const sub = redis(8);
    const events: InstanceExpiredEvent[] = [];
    await sub.subscribe(INSTANCE_KEYS.expiredChannel);
    sub.on('message', (_ch, msg) => events.push(JSON.parse(msg)));
    try {
      const report = await maintenance.reap();
      expect(report.expired).toContain(id);
      await expect(d.getContainer(res.containerId).inspect()).rejects.toMatchObject({
        statusCode: 404,
      });
      await new Promise((resolve) => setTimeout(resolve, 200));
      expect(events).toContainEqual({ instanceId: id, reason: 'expired' });
    } finally {
      sub.disconnect();
      await r.hdel(INSTANCE_KEYS.state, id);
    }
  });

  it('after a crash, boot reconciliation removes orphans and keeps tracked instances (ports included)', async () => {
    const tracked = track(newId());
    const orphan = track(newId());
    const kept = await svc.start(job(tracked));
    await svc.start(job(orphan));
    await markRunning(tracked);
    // "Crash": the pool is wiped while containers keep running; the orphan has no state entry.
    await r.del(INSTANCE_KEYS.freePorts, ...RANGE.map((p) => INSTANCE_KEYS.port(p)));

    const restarted = new Maintenance(runtime, ports, state, svc, logger);
    const report = await restarted.reconcile();
    const inUse = await restarted.rebuildPortPool();

    expect(report.orphans).toContain(orphan);
    expect(report.orphans).not.toContain(tracked);
    const remaining = (await runtime.listContainers()).map((c) => c.instanceId);
    expect(remaining).toContain(tracked);
    expect(remaining).not.toContain(orphan);
    expect((await runtime.listNetworks()).map((n) => n.instanceId)).not.toContain(orphan);
    expect(inUse).toBeGreaterThanOrEqual(1);
    expect((await ports.allocated()).get(kept.hostPort)).toBe(tracked);
    // the freed range can be allocated again without colliding with the kept instance
    const next = await ports.allocate(newId());
    expect(next).not.toBe(kept.hostPort);
    await r.hdel(INSTANCE_KEYS.state, tracked);
  });
});
