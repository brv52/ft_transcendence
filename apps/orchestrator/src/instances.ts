import {
  INSTANCE_LABELS,
  instanceContainerName,
  instanceNetworkName,
  type EndpointResult,
  type StartJob,
  type StartResult,
  type StopResult,
} from '@flaghub/shared';
import type { Logger } from './logger';
import { type ProfileConfig, profileFor } from './profiles';
import type { ContainerRuntime, ManagedContainer, PortPool } from './runtime';

export class InstanceError extends Error {
  constructor(
    readonly code: 'IMAGE_NOT_FOUND' | 'NO_FREE_PORT' | 'NOT_READY',
    message: string,
  ) {
    super(`${code}: ${message}`);
  }
}

export interface InstanceServiceOptions {
  blockEgress: boolean;
  probeHost: string;
  /** Readiness timeout of a single-host deployment; labs get `labReadyTimeoutMs`. */
  readyTimeoutMs: number;
  labReadyTimeoutMs: number;
  profiles: ProfileConfig;
  /** Injected for tests; defaults to the TCP probe. */
  waitForPort: (host: string, port: number, timeoutMs: number) => Promise<boolean>;
}

/** What the attackbox side wants to hear about (set after construction: no import cycle). */
export interface InstanceHooks {
  /** A deployment of `teamId` is up: join the team attackbox to its attachable networks. */
  started(teamId: string): Promise<void>;
  /** These containers were disconnected from removed networks (attackboxes). */
  detached(containerIds: string[]): Promise<void>;
}

export interface StartOptions {
  /** Extra labels (checker deployments carry `flaghub.check`). */
  labels?: Record<string, string>;
  /** Skip the attackbox hook (checker deployments). */
  attach?: boolean;
}

const MARKER = INSTANCE_LABELS.marker;

/**
 * Starts and stops deployments (§B4). A start is all-or-nothing: networks, then ports, then
 * containers (non-entry hosts first, the entry last), then readiness of every exposed port. Any
 * failure removes everything labeled with the instance before the job fails.
 */
export class InstanceService {
  private hooks: InstanceHooks | null = null;

  constructor(
    private readonly runtime: ContainerRuntime,
    private readonly ports: PortPool,
    private readonly opts: InstanceServiceOptions,
    private readonly logger: Logger,
  ) {}

  setHooks(hooks: InstanceHooks): void {
    this.hooks = hooks;
  }

  async start(job: StartJob, options: StartOptions = {}): Promise<StartResult> {
    const { instanceId, deploy } = job;
    // A retried job may find leftovers from a previous attempt: start from a clean slate.
    await this.cleanup(instanceId);

    for (const h of deploy.hosts) {
      if (!(await this.runtime.imageExists(h.image)))
        throw new InstanceError('IMAGE_NOT_FOUND', `${h.image} is not built on this host`);
    }
    const base = {
      [MARKER]: 'true',
      [INSTANCE_LABELS.id]: instanceId,
      [INSTANCE_LABELS.teamId]: job.teamId,
      [INSTANCE_LABELS.expiresAt]: job.expiresAt,
      ...options.labels,
    };

    try {
      const networks = new Map<string, string>();
      for (const net of deploy.networks) {
        const id = await this.runtime.createNetwork({
          name: instanceNetworkName(instanceId, net),
          internal: false,
          blockEgress: this.opts.blockEgress,
          labels: {
            ...base,
            [INSTANCE_LABELS.net]: net,
            ...(deploy.attackboxNetworks.includes(net)
              ? { [INSTANCE_LABELS.attachable]: 'true' }
              : {}),
          },
        });
        networks.set(net, id);
      }

      const endpoints: EndpointResult[] = [];
      for (const h of deploy.hosts) {
        for (const e of h.expose) {
          const port = await this.ports.allocate(instanceId);
          if (port === null)
            throw new InstanceError('NO_FREE_PORT', 'the instance port range is exhausted');
          endpoints.push({
            hostName: h.name,
            port,
            internalPort: e.port,
            protocol: e.protocol,
            label: e.label,
            ...(e.user ? { user: e.user } : {}),
          });
        }
      }

      // Non-entry hosts first, the entry last (it usually depends on the others).
      const ordered = [
        ...deploy.hosts.filter((h) => !h.entry),
        ...deploy.hosts.filter((h) => h.entry),
      ];
      const containers: { hostName: string; containerId: string }[] = [];
      for (const h of ordered) {
        const mine = endpoints.filter((e) => e.hostName === h.name);
        const [first, ...rest] = h.networks.map((n) => networks.get(n)!);
        const containerId = await this.runtime.createContainer({
          name: instanceContainerName(instanceId, h.name),
          image: h.image,
          hostname: h.name,
          labels: {
            ...base,
            [INSTANCE_LABELS.host]: h.name,
            [INSTANCE_LABELS.hostPorts]: mine.map((e) => e.port).join(','),
          },
          env: job.env,
          network: { id: first!, aliases: [h.name] },
          ports: mine.map((e) => ({ internal: e.internalPort, host: e.port })),
          profile: profileFor(h.security, this.opts.profiles, job.limits),
          readonlyRootfs: h.readonlyRootfs,
        });
        for (const n of rest) await this.runtime.connect(n, containerId, [h.name]);
        containers.push({ hostName: h.name, containerId });
      }
      for (const c of containers) await this.runtime.startContainer(c.containerId);

      const timeout =
        deploy.kind === 'lab' ? this.opts.labReadyTimeoutMs : this.opts.readyTimeoutMs;
      const ready = await Promise.all(
        endpoints.map((e) => this.opts.waitForPort(this.opts.probeHost, e.port, timeout)),
      );
      const late = endpoints.filter((_, i) => !ready[i]);
      if (late.length)
        throw new InstanceError(
          'NOT_READY',
          `${late.map((e) => `${e.hostName}:${e.internalPort}`).join(', ')} did not accept connections in time`,
        );

      this.logger.info(
        { instanceId, hosts: containers.length, ports: endpoints.map((e) => e.port) },
        'Instance running',
      );
      if (options.attach !== false && deploy.attackboxNetworks.length)
        await this.hooks
          ?.started(job.teamId)
          .catch((err: unknown) =>
            this.logger.warn({ instanceId, err: String(err) }, 'Attackbox attach failed'),
          );
      return {
        ok: true,
        kind: 'start',
        instanceId,
        containers,
        networks: [...networks.values()],
        endpoints,
      };
    } catch (err) {
      this.logger.warn({ instanceId, err: String(err) }, 'Instance start failed; rolling back');
      await this.cleanup(instanceId);
      throw err;
    }
  }

  async stop(instanceId: string): Promise<StopResult> {
    await this.cleanup(instanceId);
    return { ok: true, kind: 'stop', instanceId, stopped: true };
  }

  /** Containers of an instance (any host). */
  async containersOf(instanceId: string): Promise<ManagedContainer[]> {
    return (await this.runtime.listContainers(MARKER)).filter(
      (c) => c.labels[INSTANCE_LABELS.id] === instanceId,
    );
  }

  /**
   * Removes every container and network labeled with this instance (an attached attackbox is
   * disconnected first) and releases its ports. Idempotent.
   */
  async cleanup(instanceId: string): Promise<void> {
    for (const c of await this.containersOf(instanceId)) await this.runtime.removeContainer(c.id);
    const detached = new Set<string>();
    for (const n of await this.runtime.listNetworks(MARKER)) {
      if (n.labels[INSTANCE_LABELS.id] !== instanceId) continue;
      for (const c of await this.runtime.removeNetwork(n.id)) detached.add(c);
    }
    // Every port owned by the instance, including ones allocated before a crash.
    for (const [port, owner] of await this.ports.allocated()) {
      if (owner === instanceId) await this.ports.release(port, instanceId);
    }
    if (detached.size)
      await this.hooks
        ?.detached([...detached])
        .catch((err: unknown) =>
          this.logger.warn({ instanceId, err: String(err) }, 'Attackbox update failed'),
        );
  }
}
