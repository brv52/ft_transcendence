import { INSTANCE_LABELS } from '@flaghub/shared';
import { AttackboxService } from '../../src/attackboxes';
import { InstanceService } from '../../src/instances';
import { hostPortsOf, Maintenance } from '../../src/maintenance';
import {
  BOX,
  FakeAttackboxStore,
  FakePorts,
  FakeRuntime,
  FakeState,
  ID_A,
  ID_B,
  ID_C,
  labDeploy,
  profiles,
  silentLogger,
  startJob,
  TEAM,
} from './fakes';

const NOW = Date.parse('2026-12-04T12:00:00.000Z');

function setup() {
  const runtime = new FakeRuntime();
  const ports = new FakePorts([40000, 40001, 40002, 40003, 40004, 40005]);
  const state = new FakeState();
  const store = new FakeAttackboxStore();
  const instances = new InstanceService(
    runtime,
    ports,
    {
      blockEgress: true,
      probeHost: 'h',
      readyTimeoutMs: 1,
      labReadyTimeoutMs: 1,
      profiles,
      waitForPort: async () => true,
    },
    silentLogger,
  );
  const boxes = new AttackboxService(
    runtime,
    store,
    { image: 'flaghub/attackbox:latest', profiles, maxTtlSec: 3600, now: () => NOW },
    silentLogger,
  );
  instances.setHooks(boxes);
  const m = new Maintenance(
    runtime,
    ports,
    state,
    instances,
    boxes,
    silentLogger,
    { attackboxIdleTimeoutMs: 60_000 },
    () => NOW,
  );
  return { runtime, ports, state, store, instances, boxes, m };
}

const running = (e: number) => ({ s: 'RUNNING' as const, e });

describe('Maintenance.reap', () => {
  it('removes expired deployments (every host) and announces them; extended ones live on', async () => {
    const { runtime, ports, state, instances, m } = setup();
    await instances.start(startJob(ID_A, { deploy: labDeploy() }));
    await instances.start(startJob(ID_B));
    state.entries.set(ID_A, running(NOW - 1));
    state.entries.set(ID_B, running(NOW + 60_000));
    const report = await m.reap();
    expect(report).toEqual({ expired: [ID_A], attackboxes: { expired: [], idle: [] } });
    expect(state.published).toEqual([{ instanceId: ID_A, reason: 'expired' }]);
    expect(new Set(runtime.containers.map((c) => c.labels[INSTANCE_LABELS.id]))).toEqual(
      new Set([ID_B]),
    );
    expect([...ports.owners.values()]).toEqual([ID_B]);
  });

  it('reaps attackboxes too', async () => {
    const { store, boxes, m } = setup();
    await boxes.start({
      kind: 'attackbox:start',
      attackboxId: BOX,
      teamId: TEAM,
      expiresAt: '2026-12-04T13:00:00.000Z',
    });
    store.entries.set(BOX, { s: 'RUNNING', e: NOW - 1, t: TEAM });
    expect((await m.reap()).attackboxes).toEqual({ expired: [BOX], idle: [] });
  });
});

describe('Maintenance.reconcile', () => {
  it('removes orphans, announces gone instances, frees stray networks and leaked ports', async () => {
    const { runtime, ports, state, instances, m } = setup();
    await instances.start(startJob(ID_A, { deploy: labDeploy() })); // no state → orphan
    state.entries.set(ID_B, running(NOW + 1000)); // RUNNING, no containers → gone
    state.entries.set(ID_C, { s: 'STARTING', e: NOW + 1000 }); // queued: left alone
    await runtime.createNetwork({
      name: 'fh-stray',
      internal: false,
      blockEgress: true,
      labels: {
        [INSTANCE_LABELS.marker]: 'true',
        [INSTANCE_LABELS.id]: '99999999-9999-4999-8999-999999999999',
      },
    });
    await ports.allocate('dead-instance');
    const report = await m.reconcile();
    expect(report).toMatchObject({
      orphans: [ID_A],
      gone: [ID_B],
      strayNetworks: 1,
      leakedPorts: 1,
      checks: [],
      attackboxes: { orphans: [], gone: [], strayNetworks: 0, attached: 0 },
    });
    expect(state.published).toEqual([
      { instanceId: ID_A, reason: 'orphan' },
      { instanceId: ID_B, reason: 'gone' },
    ]);
    expect(runtime.containers).toHaveLength(0);
    expect(runtime.networks).toHaveLength(0);
    expect(ports.owners.size).toBe(0);
  });

  it('leaves running checker deployments alone and removes them once past their own expiry', async () => {
    const { runtime, instances, state, m } = setup();
    const check = (id: string, expiresAt: string) =>
      instances.start(startJob(id, { expiresAt }), {
        labels: { [INSTANCE_LABELS.check]: id },
        attach: false,
      });
    await check(ID_A, '2026-12-04T12:05:00.000Z');
    await check(ID_B, '2026-12-04T11:59:00.000Z');
    const report = await m.reconcile();
    expect(report).toMatchObject({ orphans: [], checks: [ID_B] });
    expect(state.published).toEqual([]); // checks have no API state to update
    expect(new Set(runtime.containers.map((c) => c.labels[INSTANCE_LABELS.id]))).toEqual(
      new Set([ID_A]),
    );
  });

  it('is quiet (and changes nothing) when Docker matches the state', async () => {
    const { runtime, state, instances, m } = setup();
    await instances.start(startJob());
    state.entries.set(ID_A, running(NOW + 1000));
    const calls = runtime.calls.length;
    expect(await m.reconcile()).toMatchObject({
      orphans: [],
      gone: [],
      strayNetworks: 0,
      leakedPorts: 0,
    });
    expect(runtime.calls.length).toBe(calls);
  });
});

describe('Maintenance.rebuildPortPool', () => {
  it('rebuilds from v2 multi-port and v1 single-port labels', async () => {
    const { runtime, ports, instances, m } = setup();
    await instances.start(startJob(ID_A, { deploy: labDeploy() }));
    runtime.addExternal('v1', {
      [INSTANCE_LABELS.marker]: 'true',
      [INSTANCE_LABELS.id]: ID_B,
      [INSTANCE_LABELS.hostPort]: '40005',
    });
    ports.owners.clear();
    expect(await m.rebuildPortPool()).toBe(3);
    expect(ports.owners).toEqual(
      new Map([
        [40000, ID_A],
        [40001, ID_A],
        [40005, ID_B],
      ]),
    );
    expect(ports.free).toEqual([40002, 40003, 40004]);
  });
});

describe('hostPortsOf', () => {
  it('reads both label formats and drops garbage', () => {
    expect(hostPortsOf({ [INSTANCE_LABELS.hostPorts]: '40000,40001' })).toEqual([40000, 40001]);
    expect(hostPortsOf({ [INSTANCE_LABELS.hostPorts]: '' })).toEqual([]);
    expect(hostPortsOf({ [INSTANCE_LABELS.hostPort]: '41000' })).toEqual([41000]);
    expect(hostPortsOf({ [INSTANCE_LABELS.hostPorts]: 'x,0,70000,-1,40002' })).toEqual([40002]);
    expect(hostPortsOf({})).toEqual([]);
  });
});
