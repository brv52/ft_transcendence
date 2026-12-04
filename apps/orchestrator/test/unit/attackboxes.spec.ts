import { ATTACKBOX_LABELS, INSTANCE_LABELS } from '@flaghub/shared';
import { AttackboxService, ttydPassword } from '../../src/attackboxes';
import { InstanceService } from '../../src/instances';
import {
  BOX,
  BOX_2,
  FakeAttackboxStore,
  FakePorts,
  FakeRuntime,
  ID_A,
  ID_B,
  labDeploy,
  profiles,
  silentLogger,
  startJob,
  TEAM,
  TEAM_2,
} from './fakes';

const NOW = Date.parse('2026-12-04T10:00:00Z');
const EXPIRES = '2026-12-04T11:00:00.000Z';

function setup() {
  const runtime = new FakeRuntime();
  const store = new FakeAttackboxStore();
  const boxes = new AttackboxService(
    runtime,
    store,
    { image: 'flaghub/attackbox:latest', profiles, maxTtlSec: 14_400, now: () => NOW },
    silentLogger,
  );
  const instances = new InstanceService(
    runtime,
    new FakePorts(),
    {
      blockEgress: true,
      probeHost: 'p',
      readyTimeoutMs: 1,
      labReadyTimeoutMs: 1,
      profiles,
      waitForPort: async () => true,
    },
    silentLogger,
  );
  instances.setHooks(boxes);
  const gateway = runtime.addExternal('terminal-gateway', { [ATTACKBOX_LABELS.gateway]: 'true' });
  const start = (id = BOX, teamId = TEAM) =>
    boxes.start({ kind: 'attackbox:start', attackboxId: id, teamId, expiresAt: EXPIRES });
  return { runtime, store, boxes, instances, gateway, start };
}

describe('AttackboxService.start', () => {
  it('joins a fresh internal terminal network with the gateway, runs the sandboxed box, writes the target', async () => {
    const { runtime, store, start, gateway } = setup();
    const res = await start();
    const term = runtime.netByName(`fh-term-${TEAM}`)!;
    expect(term.spec).toMatchObject({ internal: true, blockEgress: true });
    expect(term.labels).toEqual({
      [ATTACKBOX_LABELS.terminal]: 'true',
      [ATTACKBOX_LABELS.teamId]: TEAM,
    });
    expect(runtime.containers.find((c) => c.id === gateway)!.nets.has(term.id)).toBe(true);

    const box = runtime.byName(`fh-abx-${BOX}`)!;
    expect(box.labels).toEqual({
      [ATTACKBOX_LABELS.marker]: 'true',
      [ATTACKBOX_LABELS.id]: BOX,
      [ATTACKBOX_LABELS.teamId]: TEAM,
      [ATTACKBOX_LABELS.expiresAt]: EXPIRES,
    });
    expect(box.spec).toMatchObject({
      image: 'flaghub/attackbox:latest',
      ports: [],
      env: { TTYD_USER: 'hacker', TTYD_BASE: `/terminal/${BOX}`, TTYD_PORT: '7681' },
      profile: {
        name: 'attackbox',
        capAdd: expect.arrayContaining(['NET_RAW']),
        noNewPrivileges: false,
      },
    });
    expect(box.spec!.profile.capAdd).not.toContain('NET_ADMIN');

    const ip = res.ips[0]!.ip;
    expect(res).toEqual({
      ok: true,
      kind: 'attackbox:start',
      attackboxId: BOX,
      containerId: box.id,
      ips: [{ network: `fh-term-${TEAM}`, ip }],
    });
    const t = store.targets.get(BOX)!;
    expect(t.target).toEqual({
      teamId: TEAM,
      ip,
      port: 7681,
      user: 'hacker',
      password: box.spec!.env.TTYD_PASSWORD,
    });
    expect(t.target.password.length).toBeGreaterThanOrEqual(16);
    expect(t.ttl).toBe(3600 + 300);
    expect(store.active.get(BOX)).toBe(NOW);
  });

  it('joins the attachable networks of the team deployments only (entry side, no checker, no other team)', async () => {
    const { runtime, instances, start } = setup();
    await instances.start(startJob(ID_A, { deploy: labDeploy() }));
    await instances.start(startJob(ID_B, { teamId: TEAM_2 }));
    const res = await start();
    expect(runtime.netNamesOf(`fh-abx-${BOX}`)).toEqual(
      [`fh-${ID_A}-dmz`, `fh-term-${TEAM}`].sort(),
    );
    expect(res.ips.map((i) => [i.network, i.instanceId ?? null, i.net ?? null])).toEqual([
      [`fh-term-${TEAM}`, null, null],
      [`fh-${ID_A}-dmz`, ID_A, 'dmz'],
    ]);
  });

  it('reuses the team terminal network; a second team gets its own', async () => {
    const { runtime, boxes, start } = setup();
    await start(BOX);
    await boxes.stop(BOX);
    expect(runtime.netByName(`fh-term-${TEAM}`)).toBeUndefined(); // last box of the team
    await start(BOX);
    await start(BOX_2, TEAM_2);
    expect(runtime.networks.map((n) => n.name).sort()).toEqual(
      [`fh-term-${TEAM}`, `fh-term-${TEAM_2}`].sort(),
    );
  });

  it('IMAGE_NOT_FOUND without the image; a box that dies at start is rolled back', async () => {
    const { runtime, store, start } = setup();
    runtime.images.delete('flaghub/attackbox:latest');
    await expect(start()).rejects.toMatchObject({ code: 'IMAGE_NOT_FOUND' });
    runtime.images.add('flaghub/attackbox:latest');
    runtime.exitOnStart.add(`fh-abx-${BOX}`);
    await expect(start()).rejects.toThrow('NOT_READY');
    expect(runtime.byName(`fh-abx-${BOX}`)).toBeUndefined();
    expect(runtime.netByName(`fh-term-${TEAM}`)).toBeUndefined();
    expect(store.targets.size).toBe(0);
  });

  it('works (with a warning) when no gateway container exists', async () => {
    const { runtime, gateway, start } = setup();
    await runtime.removeContainer(gateway);
    await expect(start()).resolves.toMatchObject({ ok: true });
  });

  it('generates distinct strong ttyd passwords', () => {
    const a = ttydPassword();
    expect(a).toMatch(/^[\w-]{24}$/);
    expect(ttydPassword()).not.toBe(a);
  });
});

describe('attach/detach with instances', () => {
  it('joins a running box to a new deployment and announces it; stop detaches and announces again', async () => {
    const { runtime, store, instances, start } = setup();
    await start();
    await instances.start(startJob(ID_A, { deploy: labDeploy() }));
    expect(runtime.netNamesOf(`fh-abx-${BOX}`)).toContain(`fh-${ID_A}-dmz`);
    expect(runtime.netNamesOf(`fh-abx-${BOX}`)).not.toContain(`fh-${ID_A}-internal`);
    expect(store.updated.at(-1)).toEqual({
      attackboxId: BOX,
      ips: [
        expect.objectContaining({ network: `fh-term-${TEAM}` }),
        expect.objectContaining({ instanceId: ID_A, net: 'dmz' }),
      ],
    });
    await instances.stop(ID_A);
    expect(runtime.netNamesOf(`fh-abx-${BOX}`)).toEqual([`fh-term-${TEAM}`]);
    expect(store.updated.at(-1)!.ips).toHaveLength(1);
    // Another team's deployment does not touch the box.
    const before = store.updated.length;
    await instances.start(startJob(ID_B, { teamId: TEAM_2 }));
    expect(store.updated).toHaveLength(before);
  });
});

describe('AttackboxService maintenance', () => {
  const entry = (e: number, s: 'STARTING' | 'RUNNING' = 'RUNNING', t = TEAM) => ({ s, e, t });

  it('reaps expired boxes and idle ones without sessions; open sessions keep a box alive', async () => {
    const { runtime, store, boxes, start } = setup();
    await start(BOX);
    await start(BOX_2, TEAM_2);
    store.entries.set(BOX, entry(NOW - 1));
    store.entries.set(BOX_2, entry(NOW + 60_000, 'RUNNING', TEAM_2));
    store.active.set(BOX_2, NOW - 31 * 60_000);
    store.sessions.set(BOX_2, 1);
    expect(await boxes.reap(30 * 60_000)).toEqual({ expired: [BOX], idle: [] });
    store.entries.delete(BOX); // the API drops the entry when it hears the event
    store.sessions.set(BOX_2, 0);
    expect(await boxes.reap(30 * 60_000)).toEqual({ expired: [], idle: [BOX_2] });
    expect(store.expired).toEqual([
      { attackboxId: BOX, reason: 'expired' },
      { attackboxId: BOX_2, reason: 'idle' },
    ]);
    expect(runtime.containers.filter((c) => ATTACKBOX_LABELS.marker in c.labels)).toHaveLength(0);
    expect(runtime.networks).toHaveLength(0);
  });

  it('starts the idle clock on first sighting and never idles STARTING boxes', async () => {
    const { store, boxes } = setup();
    store.entries.set(BOX, entry(NOW + 60_000));
    store.entries.set(BOX_2, entry(NOW + 60_000, 'STARTING'));
    expect(await boxes.reap(1000)).toEqual({ expired: [], idle: [] });
    expect(store.active.get(BOX)).toBe(NOW);
    expect(store.active.has(BOX_2)).toBe(false);
  });

  it('reconciles orphans, gone boxes, stray terminal networks and missed attachments', async () => {
    const { runtime, store, boxes, instances, start, gateway } = setup();
    await start(BOX); // no state entry → orphan
    store.entries.set(BOX_2, entry(NOW + 60_000, 'RUNNING', TEAM_2)); // no container → gone
    await runtime.createNetwork({
      name: `fh-term-${ID_C}`,
      internal: true,
      blockEgress: true,
      labels: { [ATTACKBOX_LABELS.terminal]: 'true', [ATTACKBOX_LABELS.teamId]: ID_C },
    });
    const report = await boxes.reconcile();
    expect(report).toEqual({ orphans: [BOX], gone: [BOX_2], strayNetworks: 1, attached: 0 });
    expect(store.expired.map((e) => e.reason)).toEqual(['orphan', 'gone']);
    expect(runtime.networks).toHaveLength(0);
    store.entries.delete(BOX_2);

    // A deployment started while the box was starting (race): reconcile joins it.
    store.entries.set(BOX, entry(NOW + 60_000));
    await start(BOX);
    instances.setHooks({ started: async () => undefined, detached: async () => undefined });
    await instances.start(startJob(ID_A));
    expect(runtime.netNamesOf(`fh-abx-${BOX}`)).toEqual([`fh-term-${TEAM}`]);
    // …and the gateway left the terminal network meanwhile.
    await runtime.disconnect(runtime.netByName(`fh-term-${TEAM}`)!.id, gateway);
    expect(await boxes.reconcile()).toMatchObject({ attached: 1, orphans: [], gone: [] });
    expect(runtime.netNamesOf(`fh-abx-${BOX}`)).toContain(`fh-${ID_A}-default`);
    expect(runtime.containers.find((c) => c.id === gateway)!.nets.size).toBe(1);
  });
});

// Labels used by the checker never make a network attachable for players.
it('ignores checker deployments when attaching', async () => {
  const { runtime, instances, start } = setup();
  await instances.start(startJob(ID_A), {
    labels: { [INSTANCE_LABELS.check]: ID_A },
    attach: false,
  });
  await start();
  expect(runtime.netNamesOf(`fh-abx-${BOX}`)).toEqual([`fh-term-${TEAM}`]);
});

const ID_C = '88888888-8888-4888-8888-888888888888';
