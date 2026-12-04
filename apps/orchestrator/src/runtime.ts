import type {
  AttackboxExpiredEvent,
  AttackboxStateEntry,
  AttackboxTarget,
  AttackboxUpdatedEvent,
  InstanceExpiredEvent,
  InstanceStateEntry,
} from '@flaghub/shared';
import type { Profile } from './profiles';

/** A FlagHub-managed container (instance host, attackbox, checker or the terminal gateway). */
export interface ManagedContainer {
  id: string;
  name: string;
  labels: Record<string, string>;
  running: boolean;
  /** Network name → IP, for every network the container is attached to. */
  networks: Record<string, string>;
}

export interface ManagedNetwork {
  id: string;
  name: string;
  labels: Record<string, string>;
}

export interface NetworkSpec {
  name: string;
  labels: Record<string, string>;
  /** No gateway at all (terminal networks): no egress, no published ports. */
  internal: boolean;
  /** Masquerade off: no route to the internet, published ports still work. */
  blockEgress: boolean;
}

export interface ContainerSpec {
  name: string;
  image: string;
  hostname: string;
  labels: Record<string, string>;
  env: Record<string, string>;
  /** First network, set at create time; the others are connected before start. */
  network: { id: string; aliases: string[] };
  ports: { internal: number; host: number }[];
  profile: Profile;
  readonlyRootfs: boolean;
  entrypoint?: string[];
  cmd?: string[];
}

/** Docker operations the orchestrator needs (dockerode through the socket proxy; never exec). */
export interface ContainerRuntime {
  ping(): Promise<void>;
  /** Names of the OCI runtimes the daemon knows (`runc`, `runsc`, …). */
  runtimes(): Promise<string[]>;
  imageExists(image: string): Promise<boolean>;
  /** Tagged images whose repository starts with `prefix`. */
  listImages(prefix: string): Promise<string[]>;
  createNetwork(spec: NetworkSpec): Promise<string>;
  /**
   * Disconnects whatever is still attached (attackboxes, the gateway), then removes. A missing
   * network is not an error. Returns the ids of the containers that were disconnected.
   */
  removeNetwork(id: string): Promise<string[]>;
  createContainer(spec: ContainerSpec): Promise<string>;
  /** Idempotent: already connected is fine. */
  connect(networkId: string, containerId: string, aliases?: string[]): Promise<void>;
  /** Idempotent: not connected (or gone) is fine. */
  disconnect(networkId: string, containerId: string): Promise<void>;
  startContainer(id: string): Promise<void>;
  /** Force-removes; a missing container is not an error. */
  removeContainer(id: string): Promise<void>;
  inspectContainer(id: string): Promise<ManagedContainer | null>;
  /** Containers carrying label `marker`, running or not. */
  listContainers(marker: string): Promise<ManagedContainer[]>;
  listNetworks(marker: string): Promise<ManagedNetwork[]>;
  /** Exit code, or null when `timeoutMs` passed first (the container keeps running). */
  waitContainer(id: string, timeoutMs: number): Promise<number | null>;
  /** stdout + stderr, the last `maxBytes`. */
  logs(id: string, maxBytes: number): Promise<string>;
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

/** The API-owned attackbox state, the gateway target records and activity counters. */
export interface AttackboxStore {
  all(): Promise<Map<string, AttackboxStateEntry>>;
  setTarget(attackboxId: string, target: AttackboxTarget, ttlSec: number): Promise<void>;
  /** Target record, session counter, activity stamp. */
  clear(attackboxId: string): Promise<void>;
  touch(attackboxId: string, at: number): Promise<void>;
  /** Open terminal sessions and the last activity (epoch ms, null when never stamped). */
  activity(attackboxId: string): Promise<{ sessions: number; lastActive: number | null }>;
  publishExpired(event: AttackboxExpiredEvent): Promise<void>;
  publishUpdated(event: AttackboxUpdatedEvent): Promise<void>;
}
