import type { InstanceService } from './instances';
import type { Logger } from './logger';
import type { InstanceRuntime, InstanceStateStore, PortPool } from './runtime';

export interface ReapReport {
  expired: string[];
}

export interface ReconcileReport {
  orphans: string[];
  gone: string[];
  strayNetworks: number;
  leakedPorts: number;
}

/**
 * Background maintenance (§13.4). The API owns the instance state hash; the orchestrator owns
 * Docker. These jobs make Docker converge to the state:
 *
 * - reap:      instances past their expiry (read from the state hash, so extends are honoured)
 *              are removed and announced on the expiry channel.
 * - reconcile: containers with no state entry (orphans, e.g. after a crash mid-run) are removed;
 *              RUNNING entries whose container vanished are announced as `gone`; networks and
 *              ports left without a container are freed.
 */
export class Maintenance {
  constructor(
    private readonly runtime: InstanceRuntime,
    private readonly ports: PortPool,
    private readonly state: InstanceStateStore,
    private readonly instances: InstanceService,
    private readonly logger: Logger,
    private readonly now: () => number = Date.now,
  ) {}

  async reap(): Promise<ReapReport> {
    const state = await this.state.all();
    const expired: string[] = [];
    for (const [instanceId, entry] of state) {
      if (entry.e > this.now()) continue;
      await this.instances.cleanup(instanceId);
      await this.state.publishExpired({ instanceId, reason: 'expired' });
      expired.push(instanceId);
    }
    if (expired.length) this.logger.info({ expired }, 'Reaped expired instances');
    return { expired };
  }

  async reconcile(): Promise<ReconcileReport> {
    const [state, containers] = await Promise.all([
      this.state.all(),
      this.runtime.listContainers(),
    ]);

    const orphans = [
      ...new Set(containers.filter((c) => !state.has(c.instanceId)).map((c) => c.instanceId)),
    ];
    for (const instanceId of orphans) {
      await this.instances.cleanup(instanceId);
      await this.state.publishExpired({ instanceId, reason: 'orphan' });
    }

    const withContainer = new Set(containers.map((c) => c.instanceId));
    // STARTING entries may legitimately have no container yet (job still queued): only RUNNING counts.
    const gone = [...state]
      .filter(([id, e]) => e.s === 'RUNNING' && !withContainer.has(id))
      .map(([id]) => id);
    for (const instanceId of gone) {
      await this.instances.cleanup(instanceId);
      await this.state.publishExpired({ instanceId, reason: 'gone' });
    }

    const alive = new Set((await this.runtime.listContainers()).map((c) => c.instanceId));
    let strayNetworks = 0;
    for (const n of await this.runtime.listNetworks()) {
      if (!alive.has(n.instanceId) && !state.has(n.instanceId)) {
        await this.runtime.removeNetwork(n.id);
        strayNetworks += 1;
      }
    }

    let leakedPorts = 0;
    for (const [port, owner] of await this.ports.allocated()) {
      if (!alive.has(owner) && !state.has(owner) && (await this.ports.release(port, owner)))
        leakedPorts += 1;
    }

    const report = { orphans, gone, strayNetworks, leakedPorts };
    if (orphans.length || gone.length || strayNetworks || leakedPorts) {
      this.logger.warn(report, 'Reconciliation fixed drift');
    }
    return report;
  }

  /**
   * Boot only (before the worker consumes jobs): rebuild the port pool from the containers that
   * actually exist. Never run concurrently with starts — a port allocated for a container that is
   * still being created would be handed out twice.
   */
  async rebuildPortPool(): Promise<number> {
    const inUse = new Map<number, string>();
    for (const c of await this.runtime.listContainers()) {
      if (c.hostPort !== null) inUse.set(c.hostPort, c.instanceId);
    }
    await this.ports.reset(inUse);
    return inUse.size;
  }
}
