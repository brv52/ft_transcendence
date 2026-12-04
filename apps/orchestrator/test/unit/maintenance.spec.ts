import { InstanceService } from '../../src/instances';
import { Maintenance } from '../../src/maintenance';
import {
  FakePorts,
  FakeRuntime,
  FakeState,
  ID_A,
  ID_B,
  ID_C,
  silentLogger,
  startJob,
} from './fakes';

const NOW = Date.parse('2026-12-04T12:00:00.000Z');

async function setup() {
  const runtime = new FakeRuntime();
  const ports = new FakePorts([40000, 40001, 40002, 40003]);
  const state = new FakeState();
  const instances = new InstanceService(
    runtime,
    ports,
    { blockEgress: true, probeHost: 'h', readyTimeoutMs: 1, waitForPort: async () => true },
    silentLogger,
  );
  const m = new Maintenance(runtime, ports, state, instances, silentLogger, () => NOW);
  return { runtime, ports, state, instances, m };
}

describe('Maintenance.reap', () => {
  it('removes only instances past their expiry and announces them', async () => {
    const { runtime, ports, state, instances, m } = await setup();
    await instances.start(startJob(ID_A));
    await instances.start(startJob(ID_B));
    state.entries.set(ID_A, { s: 'RUNNING', e: NOW - 1 });
    state.entries.set(ID_B, { s: 'RUNNING', e: NOW + 60_000 });
    expect(await m.reap()).toEqual({ expired: [ID_A] });
    expect(runtime.containers.map((c) => c.instanceId)).toEqual([ID_B]);
    expect([...ports.owners.values()]).toEqual([ID_B]);
    expect(state.published).toEqual([{ instanceId: ID_A, reason: 'expired' }]);
  });

  it('honours an extended expiry (read from state, not from the immutable label)', async () => {
    const { runtime, state, instances, m } = await setup();
    await instances.start(startJob(ID_A, { expiresAt: new Date(NOW - 3600_000).toISOString() }));
    state.entries.set(ID_A, { s: 'RUNNING', e: NOW + 600_000 });
    expect((await m.reap()).expired).toEqual([]);
    expect(runtime.containers).toHaveLength(1);
  });

  it('treats the exact expiry instant as expired', async () => {
    const { state, m } = await setup();
    state.entries.set(ID_A, { s: 'RUNNING', e: NOW });
    expect((await m.reap()).expired).toEqual([ID_A]);
  });
});

describe('Maintenance.reconcile', () => {
  it('removes orphan containers (no state entry), e.g. after a crash mid-run', async () => {
    const { runtime, ports, state, instances, m } = await setup();
    await instances.start(startJob(ID_A));
    await instances.start(startJob(ID_B));
    state.entries.set(ID_B, { s: 'RUNNING', e: NOW + 1 });
    const r = await m.reconcile();
    expect(r.orphans).toEqual([ID_A]);
    expect(runtime.containers.map((c) => c.instanceId)).toEqual([ID_B]);
    expect(runtime.networks.map((n) => n.instanceId)).toEqual([ID_B]);
    expect([...ports.owners.values()]).toEqual([ID_B]);
    expect(state.published).toContainEqual({ instanceId: ID_A, reason: 'orphan' });
  });

  it('announces RUNNING entries whose container vanished, but leaves STARTING ones alone', async () => {
    const { state, m } = await setup();
    state.entries.set(ID_A, { s: 'RUNNING', e: NOW + 1 });
    state.entries.set(ID_B, { s: 'STARTING', e: NOW + 1 });
    const r = await m.reconcile();
    expect(r.gone).toEqual([ID_A]);
    expect(state.published).toEqual([{ instanceId: ID_A, reason: 'gone' }]);
  });

  it('frees stray networks and leaked ports with no container and no state', async () => {
    const { runtime, ports, state, m } = await setup();
    await runtime.createNetwork(ID_C, true);
    await ports.allocate(ID_C);
    // a STARTING instance's port must survive (its container may still be being created)
    state.entries.set(ID_B, { s: 'STARTING', e: NOW + 1 });
    await ports.allocate(ID_B);
    const r = await m.reconcile();
    expect(r).toMatchObject({ strayNetworks: 1, leakedPorts: 1 });
    expect(runtime.networks).toHaveLength(0);
    expect([...ports.owners.values()]).toEqual([ID_B]);
  });

  it('is a no-op when Docker already matches the state', async () => {
    const { state, instances, m } = await setup();
    await instances.start(startJob(ID_A));
    state.entries.set(ID_A, { s: 'RUNNING', e: NOW + 1 });
    expect(await m.reconcile()).toEqual({
      orphans: [],
      gone: [],
      strayNetworks: 0,
      leakedPorts: 0,
    });
  });
});

describe('Maintenance.rebuildPortPool', () => {
  it('marks ports of existing containers as in use and frees the rest', async () => {
    const { ports, instances, m } = await setup();
    await instances.start(startJob(ID_A));
    ports.owners.set(40003, 'stale-owner');
    expect(await m.rebuildPortPool()).toBe(1);
    expect([...ports.owners]).toEqual([[40000, ID_A]]);
    expect(ports.free.sort()).toEqual([40001, 40002, 40003]);
  });
});
