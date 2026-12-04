import type {
  AttackboxExpiredEvent,
  AttackboxStateEntry,
  AttackboxTarget,
  AttackboxUpdatedEvent,
  InstanceExpiredEvent,
  InstanceStateEntry,
  NormalizedDeploy,
  StartJob,
} from '@flaghub/shared';
import pino from 'pino';
import type { ProfileConfig } from '../../src/profiles';
import type {
  AttackboxStore,
  ContainerRuntime,
  ContainerSpec,
  InstanceStateStore,
  ManagedContainer,
  ManagedNetwork,
  NetworkSpec,
  PortPool,
} from '../../src/runtime';

export const silentLogger = pino({ level: 'silent' });

let seq = 0;
const nextId = (p: string) => `${p}-${++seq}`;

interface FakeContainer {
  id: string;
  name: string;
  labels: Record<string, string>;
  running: boolean;
  spec?: ContainerSpec;
  /** network id → aliases */
  nets: Map<string, string[]>;
}
interface FakeNetwork extends ManagedNetwork {
  spec?: NetworkSpec;
}

/** In-memory Docker: networks with members, IPs per network, label filters. */
export class FakeRuntime implements ContainerRuntime {
  images = new Set<string>(['flaghub/chal-web:latest', 'flaghub/attackbox:latest']);
  runtimeNames = ['runc'];
  containers: FakeContainer[] = [];
  networks: FakeNetwork[] = [];
  calls: string[] = [];
  failCreateContainer: Error | null = null;
  failStart: Error | null = null;
  /** Containers that exit right after start. */
  exitOnStart = new Set<string>();
  /** waitContainer answers: by container name (null = timeout). */
  exitCodes = new Map<string, number | null>();
  logText = new Map<string, string>();

  async ping() {}
  async runtimes() {
    return this.runtimeNames;
  }
  async imageExists(image: string) {
    return this.images.has(image);
  }
  async listImages(prefix: string) {
    return [...this.images].filter((i) => i.startsWith(prefix)).sort();
  }
  async createNetwork(spec: NetworkSpec) {
    if (this.networks.some((n) => n.name === spec.name))
      throw new Error(`network ${spec.name} exists`);
    const id = nextId('net');
    this.networks.push({ id, name: spec.name, labels: spec.labels, spec });
    this.calls.push(`createNetwork:${spec.name}`);
    return id;
  }
  async removeNetwork(id: string) {
    const attached = this.containers.filter((c) => c.nets.has(id)).map((c) => c.id);
    for (const c of attached) await this.disconnect(id, c);
    if (this.networks.some((n) => n.id === id)) this.calls.push(`removeNetwork:${id}`);
    this.networks = this.networks.filter((n) => n.id !== id);
    return attached;
  }
  async createContainer(spec: ContainerSpec) {
    if (this.failCreateContainer) throw this.failCreateContainer;
    if (!this.networks.some((n) => n.id === spec.network.id)) throw new Error('no such network');
    const id = nextId('ctr');
    this.containers.push({
      id,
      name: spec.name,
      labels: spec.labels,
      running: false,
      spec,
      nets: new Map([[spec.network.id, spec.network.aliases]]),
    });
    this.calls.push(`createContainer:${spec.name}`);
    return id;
  }
  async connect(networkId: string, containerId: string, aliases: string[] = []) {
    const c = this.containers.find((x) => x.id === containerId);
    if (!c || !this.networks.some((n) => n.id === networkId)) throw new Error('connect: not found');
    c.nets.set(networkId, aliases);
    this.calls.push(`connect:${networkId}:${containerId}`);
  }
  async disconnect(networkId: string, containerId: string) {
    const c = this.containers.find((x) => x.id === containerId);
    if (c?.nets.delete(networkId)) this.calls.push(`disconnect:${networkId}:${containerId}`);
  }
  async startContainer(id: string) {
    if (this.failStart) throw this.failStart;
    const c = this.containers.find((x) => x.id === id)!;
    c.running = !this.exitOnStart.has(c.name);
    this.calls.push(`start:${c.name}`);
  }
  async removeContainer(id: string) {
    if (this.containers.some((c) => c.id === id)) this.calls.push(`removeContainer:${id}`);
    this.containers = this.containers.filter((c) => c.id !== id);
  }
  private managed(c: FakeContainer): ManagedContainer {
    const networks: Record<string, string> = {};
    for (const nid of c.nets.keys()) {
      const n = this.networks.find((x) => x.id === nid);
      if (n)
        networks[n.name] = `10.${this.networks.indexOf(n) + 1}.0.${this.containers.indexOf(c) + 2}`;
    }
    return { id: c.id, name: c.name, labels: c.labels, running: c.running, networks };
  }
  async inspectContainer(id: string) {
    const c = this.containers.find((x) => x.id === id);
    return c ? this.managed(c) : null;
  }
  async listContainers(marker: string) {
    return this.containers.filter((c) => marker in c.labels).map((c) => this.managed(c));
  }
  async listNetworks(marker: string) {
    return this.networks.filter((n) => marker in n.labels).map(({ spec: _s, ...n }) => n);
  }
  async waitContainer(id: string, _timeoutMs: number) {
    const c = this.containers.find((x) => x.id === id)!;
    const code = this.exitCodes.has(c.name) ? this.exitCodes.get(c.name)! : 0;
    if (code !== null) c.running = false;
    return code;
  }
  async logs(id: string, maxBytes: number) {
    const c = this.containers.find((x) => x.id === id)!;
    return (this.logText.get(c.name) ?? '').slice(-maxBytes);
  }

  // helpers
  byName(name: string) {
    return this.containers.find((c) => c.name === name);
  }
  netByName(name: string) {
    return this.networks.find((n) => n.name === name);
  }
  netNamesOf(containerName: string) {
    const c = this.byName(containerName)!;
    return [...c.nets.keys()].map((id) => this.networks.find((n) => n.id === id)!.name).sort();
  }
  /** Adds a container as if started by compose (the terminal gateway). */
  addExternal(name: string, labels: Record<string, string>) {
    const id = nextId('ext');
    this.containers.push({ id, name, labels, running: true, nets: new Map() });
    return id;
  }
}

export class FakePorts implements PortPool {
  free: number[];
  owners = new Map<number, string>();
  constructor(readonly range: number[] = [40000, 40001, 40002, 40003, 40004]) {
    this.free = [...range];
  }
  async reset(inUse: Map<number, string>) {
    this.owners = new Map(inUse);
    this.free = this.range.filter((p) => !inUse.has(p));
  }
  async allocate(instanceId: string) {
    const p = this.free.shift();
    if (p === undefined) return null;
    this.owners.set(p, instanceId);
    return p;
  }
  async release(port: number, instanceId: string) {
    if (this.owners.get(port) !== instanceId) return false;
    this.owners.delete(port);
    this.free.push(port);
    return true;
  }
  async allocated() {
    return new Map(this.owners);
  }
}

export class FakeState implements InstanceStateStore {
  entries = new Map<string, InstanceStateEntry>();
  published: InstanceExpiredEvent[] = [];
  async all() {
    return new Map(this.entries);
  }
  async publishExpired(e: InstanceExpiredEvent) {
    this.published.push(e);
  }
}

export class FakeAttackboxStore implements AttackboxStore {
  entries = new Map<string, AttackboxStateEntry>();
  targets = new Map<string, { target: AttackboxTarget; ttl: number }>();
  sessions = new Map<string, number>();
  active = new Map<string, number>();
  expired: AttackboxExpiredEvent[] = [];
  updated: AttackboxUpdatedEvent[] = [];
  cleared: string[] = [];
  async all() {
    return new Map(this.entries);
  }
  async setTarget(id: string, target: AttackboxTarget, ttl: number) {
    this.targets.set(id, { target, ttl });
  }
  async clear(id: string) {
    this.targets.delete(id);
    this.sessions.delete(id);
    this.active.delete(id);
    this.cleared.push(id);
  }
  async touch(id: string, at: number) {
    this.active.set(id, at);
  }
  async activity(id: string) {
    return { sessions: this.sessions.get(id) ?? 0, lastActive: this.active.get(id) ?? null };
  }
  async publishExpired(e: AttackboxExpiredEvent) {
    this.expired.push(e);
  }
  async publishUpdated(e: AttackboxUpdatedEvent) {
    this.updated.push(e);
  }
}

export const ID_A = '11111111-1111-4111-8111-111111111111';
export const ID_B = '22222222-2222-4222-8222-222222222222';
export const ID_C = '33333333-3333-4333-8333-333333333333';
export const TEAM = '44444444-4444-4444-8444-444444444444';
export const TEAM_2 = '55555555-5555-4555-8555-555555555555';
export const BOX = '66666666-6666-4666-8666-666666666666';
export const BOX_2 = '77777777-7777-4777-8777-777777777777';

export const profiles: ProfileConfig = {
  sandbox: { runtime: 'runc', degraded: true },
  machine: { memory: '512m', cpus: 1, pids: 256 },
  attackbox: { memory: '512m', cpus: 1, pids: 256 },
};

export const singleDeploy = (
  over: Partial<NormalizedDeploy['hosts'][number]> = {},
): NormalizedDeploy => ({
  kind: 'single',
  security: 'strict',
  ttl: null,
  attackbox: false,
  networks: ['default'],
  attackboxNetworks: ['default'],
  hosts: [
    {
      name: 'main',
      image: 'flaghub/chal-web:latest',
      networks: ['default'],
      entry: true,
      security: 'strict',
      readonlyRootfs: true,
      expose: [{ port: 5000, protocol: 'http', label: 'Web' }],
      ...over,
    },
  ],
});

export const labDeploy = (): NormalizedDeploy => ({
  kind: 'lab',
  security: 'strict',
  ttl: 3600,
  attackbox: true,
  networks: ['dmz', 'internal'],
  attackboxNetworks: ['dmz'],
  hosts: [
    {
      name: 'web',
      image: 'flaghub/chal-web:latest',
      networks: ['dmz', 'internal'],
      entry: true,
      security: 'strict',
      readonlyRootfs: false,
      expose: [{ port: 80, protocol: 'http', label: 'Portal' }],
    },
    {
      name: 'db',
      image: 'flaghub/chal-web:latest',
      networks: ['internal'],
      entry: false,
      security: 'strict',
      readonlyRootfs: true,
      expose: [],
    },
    {
      name: 'admin',
      image: 'flaghub/chal-web:latest',
      networks: ['internal'],
      entry: false,
      security: 'machine',
      readonlyRootfs: false,
      expose: [{ port: 22, protocol: 'ssh', label: 'SSH', user: 'root' }],
    },
  ],
});

export function startJob(instanceId = ID_A, over: Partial<StartJob> = {}): StartJob {
  return {
    kind: 'start',
    instanceId,
    teamId: TEAM,
    slug: 'web-test',
    deploy: singleDeploy(),
    env: { FLAG: 'FLAG{secret}' },
    expiresAt: '2026-12-04T12:00:00.000Z',
    limits: { memory: '256m', cpus: 0.5, pids: 128 },
    ...over,
  };
}
