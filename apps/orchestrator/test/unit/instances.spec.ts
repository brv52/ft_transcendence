import { InstanceError, InstanceService } from '../../src/instances';
import { FakePorts, FakeRuntime, ID_A, ID_B, silentLogger, startJob } from './fakes';

function setup(ready = true) {
  const runtime = new FakeRuntime();
  const ports = new FakePorts();
  const waitForPort = jest.fn().mockResolvedValue(ready);
  const svc = new InstanceService(
    runtime,
    ports,
    { blockEgress: true, probeHost: 'probe.local', readyTimeoutMs: 1234, waitForPort },
    silentLogger,
  );
  return { runtime, ports, svc, waitForPort };
}

describe('InstanceService.start', () => {
  it('creates an egress-blocked network and a labeled container on an allocated port, then probes it', async () => {
    const { runtime, ports, svc, waitForPort } = setup();
    const res = await svc.start(startJob());
    expect(res).toMatchObject({ ok: true, kind: 'start', instanceId: ID_A, hostPort: 40000 });
    expect(runtime.networks).toEqual([
      expect.objectContaining({ instanceId: ID_A, blockEgress: true }),
    ]);
    const c = runtime.containers[0]!;
    expect(c.spec).toMatchObject({
      hostPort: 40000,
      internalPort: 5000,
      networkId: res.networkId,
      env: { FLAG: 'FLAG{secret}' },
      readonlyRootfs: true,
      limits: { memory: '256m', cpus: 0.5, pids: 128 },
    });
    expect(waitForPort).toHaveBeenCalledWith('probe.local', 40000, 1234);
    expect(ports.owners.get(40000)).toBe(ID_A);
  });

  it('fails with IMAGE_NOT_FOUND before allocating anything', async () => {
    const { runtime, ports, svc } = setup();
    await expect(
      svc.start(startJob(ID_A, { image: 'flaghub/chal-missing:latest' })),
    ).rejects.toMatchObject({
      code: 'IMAGE_NOT_FOUND',
    });
    expect(runtime.networks).toHaveLength(0);
    expect(ports.owners.size).toBe(0);
  });

  it('fails with NO_FREE_PORT when the range is exhausted', async () => {
    const { ports, svc } = setup();
    ports.free = [];
    await expect(svc.start(startJob())).rejects.toBeInstanceOf(InstanceError);
    await expect(svc.start(startJob())).rejects.toMatchObject({ code: 'NO_FREE_PORT' });
  });

  it('rolls back network and port when the container cannot be created', async () => {
    const { runtime, ports, svc } = setup();
    runtime.failCreateContainer = new Error('boom');
    await expect(svc.start(startJob())).rejects.toThrow('boom');
    expect(runtime.networks).toHaveLength(0);
    expect(runtime.containers).toHaveLength(0);
    expect(ports.owners.size).toBe(0);
    expect(ports.free).toContain(40000);
  });

  it('rolls back everything with NOT_READY when the probe times out', async () => {
    const { runtime, ports, svc } = setup(false);
    await expect(svc.start(startJob())).rejects.toMatchObject({ code: 'NOT_READY' });
    expect(runtime.containers).toHaveLength(0);
    expect(runtime.networks).toHaveLength(0);
    expect(ports.owners.size).toBe(0);
  });

  it('a retried job cleans leftovers of a previous attempt first (no duplicate containers or ports)', async () => {
    const { runtime, ports, svc } = setup();
    await svc.start(startJob());
    await ports.allocate(ID_A); // simulated leak: port allocated, crash before the container existed
    const second = await svc.start(startJob());
    expect(runtime.containers.filter((c) => c.instanceId === ID_A)).toHaveLength(1);
    expect(runtime.networks.filter((n) => n.instanceId === ID_A)).toHaveLength(1);
    expect([...ports.owners.values()].filter((o) => o === ID_A)).toHaveLength(1);
    expect(ports.owners.get(second.hostPort)).toBe(ID_A);
  });

  it('instances get distinct ports', async () => {
    const { svc } = setup();
    const a = await svc.start(startJob(ID_A));
    const b = await svc.start(startJob(ID_B));
    expect(a.hostPort).not.toBe(b.hostPort);
  });
});

describe('InstanceService.stop', () => {
  it('removes container and network, releases the port, and is idempotent', async () => {
    const { runtime, ports, svc } = setup();
    await svc.start(startJob());
    await svc.start(startJob(ID_B));
    expect(await svc.stop(ID_A)).toEqual({
      ok: true,
      kind: 'stop',
      instanceId: ID_A,
      stopped: true,
    });
    expect(runtime.containers.map((c) => c.instanceId)).toEqual([ID_B]);
    expect(runtime.networks.map((n) => n.instanceId)).toEqual([ID_B]);
    expect([...ports.owners.values()]).toEqual([ID_B]);
    await expect(svc.stop(ID_A)).resolves.toMatchObject({ stopped: true });
  });
});
