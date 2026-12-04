import { INSTANCE_LABELS } from '@flaghub/shared';
import { InstanceError, InstanceService } from '../../src/instances';
import {
  FakePorts,
  FakeRuntime,
  ID_A,
  ID_B,
  labDeploy,
  profiles,
  silentLogger,
  singleDeploy,
  startJob,
  TEAM,
} from './fakes';

function setup(ready: boolean | ((port: number) => boolean) = true) {
  const runtime = new FakeRuntime();
  const ports = new FakePorts();
  const waitForPort = jest.fn(async (_h: string, port: number, _t: number) =>
    typeof ready === 'function' ? ready(port) : ready,
  );
  const svc = new InstanceService(
    runtime,
    ports,
    {
      blockEgress: true,
      probeHost: 'probe.local',
      readyTimeoutMs: 1234,
      labReadyTimeoutMs: 5678,
      profiles,
      waitForPort,
    },
    silentLogger,
  );
  const hooks = {
    started: jest.fn().mockResolvedValue(undefined),
    detached: jest.fn().mockResolvedValue(undefined),
  };
  svc.setHooks(hooks);
  return { runtime, ports, svc, waitForPort, hooks };
}

describe('InstanceService.start (single)', () => {
  it('creates an egress-blocked attachable network and a labeled strict container, then probes it', async () => {
    const { runtime, ports, svc, waitForPort, hooks } = setup();
    const res = await svc.start(startJob());
    expect(res).toEqual({
      ok: true,
      kind: 'start',
      instanceId: ID_A,
      containers: [{ hostName: 'main', containerId: expect.any(String) }],
      networks: [runtime.networks[0]!.id],
      endpoints: [
        { hostName: 'main', port: 40000, internalPort: 5000, protocol: 'http', label: 'Web' },
      ],
    });
    const net = runtime.networks[0]!;
    expect(net.name).toBe(`fh-${ID_A}-default`);
    expect(net.spec).toMatchObject({ internal: false, blockEgress: true });
    expect(net.labels).toMatchObject({
      [INSTANCE_LABELS.marker]: 'true',
      [INSTANCE_LABELS.id]: ID_A,
      [INSTANCE_LABELS.teamId]: TEAM,
      [INSTANCE_LABELS.net]: 'default',
      [INSTANCE_LABELS.attachable]: 'true',
    });
    const c = runtime.byName(`fh-${ID_A}-main`)!;
    expect(c.running).toBe(true);
    expect(c.spec).toMatchObject({
      hostname: 'main',
      env: { FLAG: 'FLAG{secret}' },
      network: { id: net.id, aliases: ['main'] },
      ports: [{ internal: 5000, host: 40000 }],
      readonlyRootfs: true,
      profile: {
        name: 'strict',
        noNewPrivileges: true,
        limits: { memory: '256m', cpus: 0.5, pids: 128 },
      },
    });
    expect(c.labels).toMatchObject({
      [INSTANCE_LABELS.host]: 'main',
      [INSTANCE_LABELS.hostPorts]: '40000',
    });
    expect(waitForPort).toHaveBeenCalledWith('probe.local', 40000, 1234);
    expect(ports.owners.get(40000)).toBe(ID_A);
    expect(hooks.started).toHaveBeenCalledWith(TEAM);
  });

  it('runs machine hosts with the machine profile', async () => {
    const { runtime, svc } = setup();
    await svc.start(startJob(ID_A, { deploy: singleDeploy({ security: 'machine' }) }));
    expect(runtime.byName(`fh-${ID_A}-main`)!.spec!.profile).toMatchObject({
      name: 'machine',
      noNewPrivileges: false,
      limits: { memory: '512m' },
    });
  });

  it('fails with IMAGE_NOT_FOUND before creating anything', async () => {
    const { runtime, ports, svc } = setup();
    const deploy = singleDeploy({ image: 'flaghub/chal-missing:latest' });
    await expect(svc.start(startJob(ID_A, { deploy }))).rejects.toMatchObject({
      code: 'IMAGE_NOT_FOUND',
    });
    expect(runtime.networks).toHaveLength(0);
    expect(ports.owners.size).toBe(0);
  });

  it('fails with NO_FREE_PORT when the range is exhausted, leaving nothing behind', async () => {
    const { runtime, ports, svc } = setup();
    ports.free = [];
    await expect(svc.start(startJob())).rejects.toBeInstanceOf(InstanceError);
    await expect(svc.start(startJob())).rejects.toMatchObject({ code: 'NO_FREE_PORT' });
    expect(runtime.networks).toHaveLength(0);
  });

  it('rolls back networks and ports when a container cannot be created or started', async () => {
    const { runtime, ports, svc, hooks } = setup();
    runtime.failCreateContainer = new Error('boom');
    await expect(svc.start(startJob())).rejects.toThrow('boom');
    expect(runtime.networks).toHaveLength(0);
    expect(ports.owners.size).toBe(0);
    runtime.failCreateContainer = null;
    runtime.failStart = new Error('start failed');
    await expect(svc.start(startJob())).rejects.toThrow('start failed');
    expect(runtime.containers).toHaveLength(0);
    expect(runtime.networks).toHaveLength(0);
    expect(ports.free).toHaveLength(5);
    expect(hooks.started).not.toHaveBeenCalled();
  });

  it('fails NOT_READY naming the late port and removes everything', async () => {
    const { runtime, ports, svc } = setup(false);
    await expect(svc.start(startJob())).rejects.toThrow(
      'NOT_READY: main:5000 did not accept connections in time',
    );
    expect(runtime.containers).toHaveLength(0);
    expect(runtime.networks).toHaveLength(0);
    expect(ports.owners.size).toBe(0);
  });

  it('starts from a clean slate when a retried job finds leftovers', async () => {
    const { runtime, ports, svc } = setup();
    await svc.start(startJob());
    await svc.start(startJob());
    expect(runtime.containers).toHaveLength(1);
    expect(runtime.networks).toHaveLength(1);
    expect(ports.owners.size).toBe(1);
  });

  it('a failing attackbox hook never fails the start; checker starts skip it', async () => {
    const { svc, hooks } = setup();
    hooks.started.mockRejectedValueOnce(new Error('docker hiccup'));
    await expect(svc.start(startJob())).resolves.toMatchObject({ ok: true });
    hooks.started.mockClear();
    await svc.start(startJob(ID_B), { attach: false, labels: { [INSTANCE_LABELS.check]: ID_B } });
    expect(hooks.started).not.toHaveBeenCalled();
  });
});

describe('InstanceService.start (lab)', () => {
  it('creates every network, attaches multi-homed hosts, starts the entry last, probes all exposed ports', async () => {
    const { runtime, svc, waitForPort } = setup();
    const res = await svc.start(
      startJob(ID_A, { deploy: labDeploy(), env: { FLAG_WEB: 'a', FLAG_DB: 'b' } }),
    );
    expect(
      runtime.networks.map((n) => [n.name, n.labels[INSTANCE_LABELS.attachable] ?? null]),
    ).toEqual([
      [`fh-${ID_A}-dmz`, 'true'],
      [`fh-${ID_A}-internal`, null],
    ]);
    expect(res.networks).toHaveLength(2);
    expect(res.containers.map((c) => c.hostName)).toEqual(['db', 'admin', 'web']);
    expect(runtime.calls.filter((c) => c.startsWith('start:'))).toEqual([
      `start:fh-${ID_A}-db`,
      `start:fh-${ID_A}-admin`,
      `start:fh-${ID_A}-web`,
    ]);
    expect(runtime.netNamesOf(`fh-${ID_A}-web`)).toEqual([`fh-${ID_A}-dmz`, `fh-${ID_A}-internal`]);
    expect(runtime.netNamesOf(`fh-${ID_A}-db`)).toEqual([`fh-${ID_A}-internal`]);
    // Every host gets every flag; the admin host runs the machine profile.
    expect(runtime.byName(`fh-${ID_A}-db`)!.spec!.env).toEqual({ FLAG_WEB: 'a', FLAG_DB: 'b' });
    expect(runtime.byName(`fh-${ID_A}-admin`)!.spec!.profile.name).toBe('machine');
    expect(runtime.byName(`fh-${ID_A}-db`)!.labels[INSTANCE_LABELS.hostPorts]).toBe('');
    expect(res.endpoints).toEqual([
      { hostName: 'web', port: 40000, internalPort: 80, protocol: 'http', label: 'Portal' },
      {
        hostName: 'admin',
        port: 40001,
        internalPort: 22,
        protocol: 'ssh',
        label: 'SSH',
        user: 'root',
      },
    ]);
    expect(waitForPort.mock.calls.map((c) => [c[1], c[2]])).toEqual([
      [40000, 5678],
      [40001, 5678],
    ]);
  });

  it('a lab with one late host is removed entirely (atomic)', async () => {
    const { runtime, ports, svc } = setup((port) => port !== 40001);
    await expect(svc.start(startJob(ID_A, { deploy: labDeploy() }))).rejects.toThrow('admin:22');
    expect(runtime.containers).toHaveLength(0);
    expect(runtime.networks).toHaveLength(0);
    expect(ports.owners.size).toBe(0);
  });
});

describe('InstanceService.stop / cleanup', () => {
  it('removes every container and network of the instance only, and releases its ports', async () => {
    const { runtime, ports, svc } = setup();
    await svc.start(startJob(ID_A, { deploy: labDeploy() }));
    await svc.start(startJob(ID_B));
    await expect(svc.stop(ID_A)).resolves.toEqual({
      ok: true,
      kind: 'stop',
      instanceId: ID_A,
      stopped: true,
    });
    expect(runtime.containers.map((c) => c.labels[INSTANCE_LABELS.id])).toEqual([ID_B]);
    expect(runtime.networks.map((n) => n.labels[INSTANCE_LABELS.id])).toEqual([ID_B]);
    expect([...ports.owners.values()]).toEqual([ID_B]);
    await expect(svc.stop(ID_A)).resolves.toMatchObject({ stopped: true }); // idempotent
  });

  it('disconnects attached containers (attackboxes) first and reports them', async () => {
    const { runtime, svc, hooks } = setup();
    await svc.start(startJob());
    const box = runtime.addExternal('fh-abx-x', { 'flaghub.attackbox': 'true' });
    await runtime.connect(runtime.networks[0]!.id, box);
    await svc.stop(ID_A);
    expect(runtime.networks).toHaveLength(0);
    expect(runtime.calls).toContain(
      `disconnect:${runtime.calls.find((c) => c.startsWith('removeNetwork:'))!.split(':')[1]}:${box}`,
    );
    expect(hooks.detached).toHaveBeenCalledWith([box]);
    hooks.detached.mockRejectedValueOnce(new Error('x'));
    await svc.start(startJob());
    await runtime.connect(runtime.networks[0]!.id, box);
    await expect(svc.stop(ID_A)).resolves.toMatchObject({ stopped: true });
  });

  it('releases ports allocated before a crash even without a container', async () => {
    const { ports, svc } = setup();
    await ports.allocate(ID_A);
    await svc.cleanup(ID_A);
    expect(ports.owners.size).toBe(0);
  });
});
