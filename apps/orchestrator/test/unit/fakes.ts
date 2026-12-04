import type { InstanceExpiredEvent, InstanceStateEntry, StartJob } from '@flaghub/shared';
import pino from 'pino';
import type {
  ContainerSpec,
  InstanceContainer,
  InstanceNetwork,
  InstanceRuntime,
  InstanceStateStore,
  PortPool,
} from '../../src/runtime';

export const silentLogger = pino({ level: 'silent' });

let seq = 0;
const nextId = (p: string) => `${p}-${++seq}`;

export class FakeRuntime implements InstanceRuntime {
  images = new Set<string>(['flaghub/chal-web:latest']);
  containers: (InstanceContainer & { spec?: ContainerSpec })[] = [];
  networks: (InstanceNetwork & { blockEgress?: boolean })[] = [];
  failCreateContainer: Error | null = null;
  calls: string[] = [];

  async ping() {}
  async imageExists(image: string) {
    return this.images.has(image);
  }
  async createNetwork(instanceId: string, blockEgress: boolean) {
    const id = nextId('net');
    this.networks.push({ id, instanceId, blockEgress });
    this.calls.push(`createNetwork:${instanceId}`);
    return id;
  }
  async createAndStartContainer(spec: ContainerSpec) {
    if (this.failCreateContainer) throw this.failCreateContainer;
    const id = nextId('ctr');
    this.containers.push({
      id,
      instanceId: spec.instanceId,
      hostPort: spec.hostPort,
      running: true,
      spec,
    });
    return id;
  }
  async removeContainer(id: string) {
    this.calls.push(`removeContainer:${id}`);
    this.containers = this.containers.filter((c) => c.id !== id);
  }
  async removeNetwork(id: string) {
    this.calls.push(`removeNetwork:${id}`);
    this.networks = this.networks.filter((n) => n.id !== id);
  }
  async listContainers() {
    return this.containers.map(({ spec: _s, ...c }) => c);
  }
  async listNetworks() {
    return this.networks.map(({ blockEgress: _b, ...n }) => n);
  }
}

export class FakePorts implements PortPool {
  free: number[];
  owners = new Map<number, string>();
  constructor(readonly range: number[] = [40000, 40001, 40002]) {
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

export const ID_A = '11111111-1111-4111-8111-111111111111';
export const ID_B = '22222222-2222-4222-8222-222222222222';
export const ID_C = '33333333-3333-4333-8333-333333333333';

export function startJob(instanceId = ID_A, over: Partial<StartJob> = {}): StartJob {
  return {
    kind: 'start',
    instanceId,
    image: 'flaghub/chal-web:latest',
    internalPort: 5000,
    protocol: 'HTTP',
    env: { FLAG: 'FLAG{secret}' },
    expiresAt: '2026-12-04T12:00:00.000Z',
    readonlyRootfs: true,
    limits: { memory: '256m', cpus: 0.5, pids: 128 },
    ...over,
  };
}
