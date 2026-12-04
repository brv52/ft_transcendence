import { connect } from 'node:net';
import {
  ATTACKBOX_KEYS,
  ATTACKBOX_LABELS,
  AttackboxTarget,
  encodeAttackboxState,
  encodeInstanceState,
  INSTANCE_KEYS,
  INSTANCE_LABELS,
  type InstanceExpiredEvent,
  type NormalizedDeploy,
} from '@flaghub/shared';
import type Docker from 'dockerode';
import pino from 'pino';
import type Redis from 'ioredis';
import { AttackboxService } from '../../src/attackboxes';
import { CheckRunner } from '../../src/checks';
import { DockerRuntime, parseBytes } from '../../src/docker-runtime';
import { InstanceService } from '../../src/instances';
import { Maintenance } from '../../src/maintenance';
import { RedisPortPool } from '../../src/ports';
import { waitForPort } from '../../src/probe';
import { detectSandbox, MACHINE_CAPS, type ProfileConfig, STRICT_CAPS } from '../../src/profiles';
import { RedisAttackboxStore, RedisInstanceState } from '../../src/redis-state';
import {
  buildTestAttackbox,
  buildTestImage,
  docker,
  DOCKER_HOST,
  execIn,
  newId,
  purge,
  redis,
  TEST_ATTACKBOX,
  TEST_IMAGE,
} from './helpers';

const RANGE = Array.from({ length: 12 }, (_, i) => 41100 + i);
const logger = pino({ level: 'silent' });
const limits = { memory: '64m', cpus: 0.25, pids: 64 };
const small = { memory: '64m', cpus: 0.25, pids: 64 };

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

const host = (
  name: string,
  over: Partial<NormalizedDeploy['hosts'][number]> = {},
): NormalizedDeploy['hosts'][number] => ({
  name,
  image: TEST_IMAGE,
  networks: ['default'],
  entry: false,
  security: 'strict',
  readonlyRootfs: true,
  expose: [],
  ...over,
});
const single = (security: 'strict' | 'machine' = 'strict'): NormalizedDeploy => ({
  kind: 'single',
  security,
  ttl: null,
  attackbox: false,
  networks: ['default'],
  attackboxNetworks: ['default'],
  hosts: [
    host('main', {
      entry: true,
      security,
      expose: [{ port: 8080, protocol: 'tcp', label: 'TCP' }],
    }),
  ],
});
const lab = (): NormalizedDeploy => ({
  kind: 'lab',
  security: 'strict',
  ttl: 3600,
  attackbox: true,
  networks: ['dmz', 'internal'],
  attackboxNetworks: ['dmz'],
  hosts: [
    host('web', {
      networks: ['dmz', 'internal'],
      entry: true,
      expose: [{ port: 8080, protocol: 'tcp', label: 'Portal' }],
    }),
    host('db', { networks: ['internal'] }),
  ],
});

/** From inside `containerId`: can `target:port` be reached (busybox nc)? */
const reaches = async (d: Docker, containerId: string, target: string, port = 8080) =>
  (await execIn(d, containerId, [
    'sh',
    '-c',
    `nc -w 2 ${target} ${port} </dev/null | grep -q .`,
  ])) === 0;

describe('Orchestrator against a real Docker daemon', () => {
  let d: Docker;
  let r: Redis;
  let runtime: DockerRuntime;
  let ports: RedisPortPool;
  let state: RedisInstanceState;
  let store: RedisAttackboxStore;
  let svc: InstanceService;
  let boxes: AttackboxService;
  let maintenance: Maintenance;
  let profiles: ProfileConfig;
  let gatewayId: string;
  const created: string[] = [];
  const TEAM = newId();
  const OTHER_TEAM = newId();
  created.push(TEAM, OTHER_TEAM);

  const track = (id: string) => (created.push(id), id);
  const job = (instanceId: string, deploy: NormalizedDeploy = single(), teamId: string = TEAM) => ({
    kind: 'start' as const,
    instanceId,
    teamId,
    slug: 'orch-test',
    deploy,
    env: { FLAG: 'FLAG{integration}' },
    expiresAt: new Date(Date.now() + 600_000).toISOString(),
    limits,
  });
  const markRunning = (id: string, expiresAt = Date.now() + 600_000) =>
    r.hset(INSTANCE_KEYS.state, id, encodeInstanceState('RUNNING', new Date(expiresAt)));
  const containerOf = async (instanceId: string, hostName: string) =>
    (await svc.containersOf(instanceId)).find((c) => c.labels[INSTANCE_LABELS.host] === hostName)!;
  const startBox = (id: string, teamId: string = TEAM) =>
    boxes.start({
      kind: 'attackbox:start',
      attackboxId: id,
      teamId,
      expiresAt: new Date(Date.now() + 600_000).toISOString(),
    });

  beforeAll(async () => {
    buildTestImage();
    buildTestAttackbox();
    d = docker();
    r = redis(8);
    await r.flushdb();
    runtime = DockerRuntime.fromHost(DOCKER_HOST);
    ports = new RedisPortPool(r, RANGE);
    await ports.reset(new Map());
    state = new RedisInstanceState(r);
    store = new RedisAttackboxStore(r);
    profiles = {
      sandbox: detectSandbox(await runtime.runtimes(), 'auto'),
      machine: small,
      attackbox: small,
    };
    svc = new InstanceService(
      runtime,
      ports,
      {
        blockEgress: true,
        probeHost: '127.0.0.1',
        readyTimeoutMs: 15_000,
        labReadyTimeoutMs: 20_000,
        profiles,
        waitForPort,
      },
      logger,
    );
    boxes = new AttackboxService(
      runtime,
      store,
      { image: TEST_ATTACKBOX, profiles, maxTtlSec: 3600 },
      logger,
    );
    svc.setHooks(boxes);
    maintenance = new Maintenance(runtime, ports, state, svc, boxes, logger, {
      attackboxIdleTimeoutMs: 600_000,
    });
    // Stand-in terminal gateway, like the compose service (labelled, on no network of ours yet).
    const gw = await d.createContainer({
      Image: TEST_IMAGE,
      Cmd: ['sleep', '600'],
      Labels: { [ATTACKBOX_LABELS.gateway]: 'true', 'flaghub.test.owner': TEAM },
    });
    await gw.start();
    gatewayId = gw.id;
  });

  afterAll(async () => {
    await purge(d, created);
    await r.flushdb();
    r.disconnect();
  });

  it('starts a hardened strict instance: limits, caps, labels, an egress-blocked ICC network', async () => {
    const id = track(newId());
    const res = await svc.start(job(id));
    const port = res.endpoints[0]!.port;
    expect(RANGE).toContain(port);
    expect(await readBanner(port)).toBe('ok');

    const info = await d.getContainer(res.containers[0]!.containerId).inspect();
    expect(info.Name).toBe(`/fh-${id}-main`);
    expect(info.Config.User).toBe('ctf');
    expect(info.Config.Labels).toMatchObject({
      [INSTANCE_LABELS.marker]: 'true',
      [INSTANCE_LABELS.id]: id,
      [INSTANCE_LABELS.teamId]: TEAM,
      [INSTANCE_LABELS.host]: 'main',
      [INSTANCE_LABELS.hostPorts]: String(port),
    });
    expect(info.Config.Env).toContain('FLAG=FLAG{integration}');
    const hc = info.HostConfig;
    expect(hc.Memory).toBe(parseBytes('64m'));
    expect(hc.MemorySwap).toBe(parseBytes('64m'));
    expect(hc.NanoCpus).toBe(250_000_000);
    expect(hc.PidsLimit).toBe(64);
    expect(hc.CapDrop).toEqual(['ALL']);
    expect([...(hc.CapAdd ?? [])].sort()).toEqual([...STRICT_CAPS].sort());
    expect(hc.SecurityOpt).toContain('no-new-privileges:true');
    expect(hc.ReadonlyRootfs).toBe(true);
    expect(hc.Privileged).toBe(false);
    expect(hc.RestartPolicy?.Name).toBe('no');
    expect(hc.Tmpfs).toEqual({ '/tmp': 'rw,noexec,nosuid,size=16m' });

    const net = await d.getNetwork(res.networks[0]!).inspect();
    expect(net.Name).toBe(`fh-${id}-default`);
    expect(net.Options).toMatchObject({
      'com.docker.network.bridge.enable_ip_masquerade': 'false',
      'com.docker.network.bridge.enable_icc': 'true',
    });
    expect(await ports.allocated()).toEqual(new Map([[port, id]]));
    await svc.stop(id);
  });

  it('runs machine hosts without no-new-privileges, with the extra caps and the detected runtime', async () => {
    const id = track(newId());
    const res = await svc.start(job(id, single('machine')));
    const hc = (await d.getContainer(res.containers[0]!.containerId).inspect()).HostConfig;
    expect(hc.SecurityOpt ?? []).not.toContain('no-new-privileges:true');
    expect([...(hc.CapAdd ?? [])].sort()).toEqual([...MACHINE_CAPS].sort());
    expect(hc.ReadonlyRootfs).toBe(false);
    expect(hc.Tmpfs).toEqual({ '/tmp': 'rw,exec,nosuid,size=64m' });
    expect(hc.Runtime).toBe(profiles.sandbox.runtime);
    await svc.stop(id);
  });

  it('blocks outbound internet from inside an instance', async () => {
    const id = track(newId());
    const res = await svc.start(job(id));
    const probe = [
      'sh',
      '-c',
      'nc -z -w 3 1.1.1.1 443 || wget -q -T 3 -O /dev/null http://1.1.1.1',
    ];
    expect(await execIn(d, res.containers[0]!.containerId, probe)).not.toBe(0);
    await svc.stop(id);
  });

  it('a lab: hosts talk by name on shared networks; only the entry host is published', async () => {
    const id = track(newId());
    const res = await svc.start(job(id, lab()));
    expect(res.containers.map((c) => c.hostName)).toEqual(['db', 'web']);
    expect(res.endpoints).toEqual([
      expect.objectContaining({ hostName: 'web', internalPort: 8080, protocol: 'tcp' }),
    ]);
    expect(await readBanner(res.endpoints[0]!.port)).toBe('ok');
    const web = await containerOf(id, 'web');
    const db = await containerOf(id, 'db');
    expect(Object.keys(web.networks).sort()).toEqual([`fh-${id}-dmz`, `fh-${id}-internal`]);
    expect(Object.keys(db.networks)).toEqual([`fh-${id}-internal`]);
    expect(await reaches(d, web.id, 'db')).toBe(true); // pivot path exists
    await svc.stop(id);
    expect(await svc.containersOf(id)).toEqual([]);
  });

  it('a lab that cannot start completely (second image missing) leaves nothing behind', async () => {
    const id = track(newId());
    const deploy = lab();
    deploy.hosts[1]!.image = 'flaghub/chal-does-not-exist:latest';
    await expect(svc.start(job(id, deploy))).rejects.toMatchObject({ code: 'IMAGE_NOT_FOUND' });
    const broken = lab();
    broken.hosts[0]!.expose = [{ port: 9999, protocol: 'tcp', label: 'dead' }]; // nothing listens
    await expect(svc.start(job(id, broken))).rejects.toThrow('NOT_READY');
    expect(await svc.containersOf(id)).toEqual([]);
    expect(
      (await runtime.listNetworks(INSTANCE_LABELS.marker)).some(
        (n) => n.labels[INSTANCE_LABELS.id] === id,
      ),
    ).toBe(false);
    expect([...(await ports.allocated()).values()]).not.toContain(id);
  }, 60_000);

  it('the attackbox: terminal network with the gateway, entry-side access only, no other team, no internet', async () => {
    const TEAM = track(newId()); // a team of its own: no deployment of another test interferes
    const labId = track(newId());
    const otherId = track(newId());
    const boxId = track(newId());
    await svc.start(job(labId, lab(), TEAM));
    await svc.start(job(otherId, single(), OTHER_TEAM));

    const res = await startBox(boxId, TEAM);
    const term = await d.getNetwork(`fh-term-${TEAM}`).inspect();
    expect(term.Internal).toBe(true);
    expect(Object.keys(term.Containers ?? {}).sort()).toEqual([gatewayId, res.containerId].sort());
    expect(res.ips.map((i) => i.network).sort()).toEqual(
      [`fh-${labId}-dmz`, `fh-term-${TEAM}`].sort(),
    );

    const info = await d.getContainer(res.containerId).inspect();
    expect(info.HostConfig.CapAdd).toContain('NET_RAW');
    expect(info.HostConfig.CapAdd).not.toContain('NET_ADMIN');
    expect(info.HostConfig.PortBindings ?? {}).toEqual({});
    const target = AttackboxTarget.parse(JSON.parse((await r.get(ATTACKBOX_KEYS.target(boxId)))!));
    expect(target).toMatchObject({
      teamId: TEAM,
      port: 7681,
      user: 'hacker',
      ip: res.ips.find((i) => i.network === `fh-term-${TEAM}`)!.ip,
    });
    expect(info.Config.Env).toContain(`TTYD_PASSWORD=${target.password}`);

    // From the box: the lab entry yes, the internal host only by pivoting, never the other team.
    expect(await reaches(d, res.containerId, 'web')).toBe(true);
    expect(await reaches(d, res.containerId, 'db')).toBe(false);
    const otherIp = (await containerOf(otherId, 'main')).networks[`fh-${otherId}-default`]!;
    expect(await reaches(d, res.containerId, otherIp)).toBe(false);
    expect(await execIn(d, res.containerId, ['sh', '-c', 'nc -z -w 3 1.1.1.1 443'])).not.toBe(0);
    // The gateway reaches the terminal (stand-in ttyd answers on 7681).
    expect(await reaches(d, gatewayId, target.ip, 7681)).toBe(true);

    // Instance stop detaches the box first; box stop removes the terminal network.
    await svc.stop(labId);
    expect(Object.keys((await runtime.inspectContainer(res.containerId))!.networks)).toEqual([
      `fh-term-${TEAM}`,
    ]);
    await boxes.stop(boxId);
    await expect(d.getNetwork(`fh-term-${TEAM}`).inspect()).rejects.toMatchObject({
      statusCode: 404,
    });
    expect(await r.get(ATTACKBOX_KEYS.target(boxId))).toBeNull();
    await svc.stop(otherId);
  }, 90_000);

  it('a lab started after the box joins it right away', async () => {
    const TEAM = track(newId());
    const boxId = track(newId());
    const labId = track(newId());
    const { containerId } = await startBox(boxId, TEAM);
    await svc.start(job(labId, lab(), TEAM));
    const nets = Object.keys((await runtime.inspectContainer(containerId))!.networks);
    expect(nets.sort()).toEqual([`fh-${labId}-dmz`, `fh-term-${TEAM}`].sort());
    await svc.stop(labId);
    await boxes.stop(boxId);
  }, 60_000);

  it('the checker runs the solver against a throwaway lab and removes everything', async () => {
    const checkId = track(newId());
    const runner = new CheckRunner(
      runtime,
      svc,
      { image: TEST_ATTACKBOX, profiles, limits },
      logger,
    );
    // A shell "solve.py" (the test image's python3 runs sh): reads the lab entry, prints a flag.
    const solver =
      'echo "banner=$(nc -w 2 $TARGET_HOST 8080 </dev/null)"; echo "$EXPECTED_FLAGS"; echo "$TARGET_PORTS"';
    const res = await runner.run({
      kind: 'check',
      checkId,
      challengeId: newId(),
      slug: 'orch-test',
      deploy: lab(),
      env: { FLAG: 'x' },
      expected: { flag: 'FLAG{checker}' },
      solver: Buffer.from(solver).toString('base64'),
      timeoutSec: 30,
    });
    expect(res).toMatchObject({ status: 'PASSED', exitCode: 0 });
    expect(res.output).toContain('banner=ok');
    expect(res.output).toContain('{"flag":"FLAG{checker}"}');
    expect(res.output).toContain('"host":"web","port":8080');
    expect(await svc.containersOf(checkId)).toEqual([]);

    const failing = await runner.run({
      kind: 'check',
      checkId: track(newId()),
      challengeId: newId(),
      slug: 'orch-test',
      deploy: single(),
      env: {},
      solver: Buffer.from('echo nope; exit 4').toString('base64'),
      timeoutSec: 30,
    });
    expect(failing).toMatchObject({ status: 'FAILED', exitCode: 4, output: 'nope\n' });
  }, 90_000);

  it('the reaper removes an expired instance and announces it on the expiry channel', async () => {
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
      await expect(d.getContainer(res.containers[0]!.containerId).inspect()).rejects.toMatchObject({
        statusCode: 404,
      });
      await new Promise((resolve) => setTimeout(resolve, 200));
      expect(events).toContainEqual({ instanceId: id, reason: 'expired' });
    } finally {
      sub.disconnect();
      await r.hdel(INSTANCE_KEYS.state, id);
    }
  });

  it('after a crash, reconciliation removes orphans (instances and boxes) and keeps tracked ones', async () => {
    const tracked = track(newId());
    const orphan = track(newId());
    const boxId = track(newId());
    const kept = await svc.start(job(tracked, lab()));
    await svc.start(job(orphan));
    await markRunning(tracked);
    const ORPHAN_TEAM = track(newId());
    await startBox(boxId, ORPHAN_TEAM); // no attackbox state entry → orphan
    // "Crash": the pool is wiped while containers keep running.
    await r.del(INSTANCE_KEYS.freePorts, ...RANGE.map((p) => INSTANCE_KEYS.port(p)));

    const report = await maintenance.reconcile();
    const inUse = await maintenance.rebuildPortPool();
    expect(report.orphans).toContain(orphan);
    expect(report.orphans).not.toContain(tracked);
    expect(report.attackboxes.orphans).toEqual([boxId]);
    await expect(d.getNetwork(`fh-term-${ORPHAN_TEAM}`).inspect()).rejects.toMatchObject({
      statusCode: 404,
    });
    expect((await svc.containersOf(tracked)).length).toBe(2);
    expect(await svc.containersOf(orphan)).toEqual([]);
    expect(inUse).toBeGreaterThanOrEqual(1);
    expect((await ports.allocated()).get(kept.endpoints[0]!.port)).toBe(tracked);
    await r.hdel(INSTANCE_KEYS.state, tracked);
    await svc.stop(tracked);
  }, 60_000);

  it('an expired attackbox is reaped and announced', async () => {
    const boxId = track(newId());
    await startBox(boxId);
    await r.hset(
      ATTACKBOX_KEYS.state,
      boxId,
      encodeAttackboxState('RUNNING', new Date(Date.now() - 1), TEAM),
    );
    const report = await maintenance.reap();
    expect(report.attackboxes.expired).toEqual([boxId]);
    expect(await boxes.boxes()).toEqual([]);
    await r.hdel(ATTACKBOX_KEYS.state, boxId);
  });
});
