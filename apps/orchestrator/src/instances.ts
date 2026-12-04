import type { StartJob, StartResult, StopResult } from '@flaghub/shared';
import type { Logger } from './logger';
import type { InstanceRuntime, PortPool } from './runtime';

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
  readyTimeoutMs: number;
  /** Injected for tests; defaults to the TCP probe. */
  waitForPort: (host: string, port: number, timeoutMs: number) => Promise<boolean>;
}

/**
 * Starts and stops challenge instances (§13.3). Every start is all-or-nothing: on any failure the
 * container, network and port allocated so far are released before the job fails, so a failed
 * start never leaks resources.
 */
export class InstanceService {
  constructor(
    private readonly runtime: InstanceRuntime,
    private readonly ports: PortPool,
    private readonly opts: InstanceServiceOptions,
    private readonly logger: Logger,
  ) {}

  async start(job: StartJob): Promise<StartResult> {
    const { instanceId } = job;
    // A retried job may find leftovers from a previous attempt: start from a clean slate.
    await this.cleanup(instanceId);

    if (!(await this.runtime.imageExists(job.image))) {
      throw new InstanceError('IMAGE_NOT_FOUND', `${job.image} is not built on this host`);
    }
    const hostPort = await this.ports.allocate(instanceId);
    if (hostPort === null)
      throw new InstanceError('NO_FREE_PORT', 'the instance port range is exhausted');

    let networkId: string | null = null;
    try {
      networkId = await this.runtime.createNetwork(instanceId, this.opts.blockEgress);
      const containerId = await this.runtime.createAndStartContainer({
        instanceId,
        image: job.image,
        internalPort: job.internalPort,
        hostPort,
        networkId,
        env: job.env,
        expiresAt: job.expiresAt,
        readonlyRootfs: job.readonlyRootfs,
        limits: job.limits,
      });
      if (!(await this.opts.waitForPort(this.opts.probeHost, hostPort, this.opts.readyTimeoutMs))) {
        throw new InstanceError('NOT_READY', `port ${hostPort} did not accept connections in time`);
      }
      this.logger.info({ instanceId, hostPort, containerId }, 'Instance running');
      return { ok: true, kind: 'start', instanceId, containerId, networkId, hostPort };
    } catch (err) {
      this.logger.warn({ instanceId, err: String(err) }, 'Instance start failed; rolling back');
      await this.cleanup(instanceId);
      if (networkId) await this.runtime.removeNetwork(networkId);
      await this.ports.release(hostPort, instanceId);
      throw err;
    }
  }

  async stop(instanceId: string): Promise<StopResult> {
    await this.cleanup(instanceId);
    return { ok: true, kind: 'stop', instanceId, stopped: true };
  }

  /**
   * Removes every container and network labeled with this instance and releases their ports.
   * Idempotent: stopping an already-stopped instance is a no-op.
   */
  async cleanup(instanceId: string): Promise<void> {
    const containers = (await this.runtime.listContainers()).filter(
      (c) => c.instanceId === instanceId,
    );
    for (const c of containers) {
      await this.runtime.removeContainer(c.id);
      if (c.hostPort !== null) await this.ports.release(c.hostPort, instanceId);
    }
    const networks = (await this.runtime.listNetworks()).filter((n) => n.instanceId === instanceId);
    for (const n of networks) await this.runtime.removeNetwork(n.id);
    // A crash between allocation and container creation leaves a port with no labeled container.
    for (const [port, owner] of await this.ports.allocated()) {
      if (owner === instanceId) await this.ports.release(port, instanceId);
    }
  }
}
