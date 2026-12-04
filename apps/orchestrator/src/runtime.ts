import type { InstanceExpiredEvent, InstanceStateEntry } from '@flaghub/shared';

/** An instance container as seen through its labels. */
export interface InstanceContainer {
  id: string;
  instanceId: string;
  hostPort: number | null;
  running: boolean;
}

export interface InstanceNetwork {
  id: string;
  instanceId: string;
}

export interface ContainerSpec {
  instanceId: string;
  image: string;
  internalPort: number;
  hostPort: number;
  networkId: string;
  env: Record<string, string>;
  expiresAt: string;
  readonlyRootfs: boolean;
  limits: { memory: string; cpus: number; pids: number };
}

/** Docker operations the orchestrator needs (implemented with dockerode via the socket proxy). */
export interface InstanceRuntime {
  ping(): Promise<void>;
  imageExists(image: string): Promise<boolean>;
  createNetwork(instanceId: string, blockEgress: boolean): Promise<string>;
  createAndStartContainer(spec: ContainerSpec): Promise<string>;
  /** Force-removes; a missing container is not an error. */
  removeContainer(id: string): Promise<void>;
  /** A missing network is not an error. */
  removeNetwork(id: string): Promise<void>;
  listContainers(): Promise<InstanceContainer[]>;
  listNetworks(): Promise<InstanceNetwork[]>;
}

/** Host port pool (Redis set; atomic allocate/release). */
export interface PortPool {
  /** Rebuilds the pool: every port of the range except `inUse` (port → owner instanceId). */
  reset(inUse: Map<number, string>): Promise<void>;
  allocate(instanceId: string): Promise<number | null>;
  /** Releases only if `instanceId` still owns the port (no double free). */
  release(port: number, instanceId: string): Promise<boolean>;
  /** port → owner, for every allocated port. */
  allocated(): Promise<Map<number, string>>;
}

/** The API-owned instance state in Redis, plus the expiry notification channel. */
export interface InstanceStateStore {
  all(): Promise<Map<string, InstanceStateEntry>>;
  publishExpired(event: InstanceExpiredEvent): Promise<void>;
}
