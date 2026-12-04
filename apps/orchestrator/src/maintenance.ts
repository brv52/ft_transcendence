import { INSTANCE_LABELS } from '@flaghub/shared';
import type { AttackboxService } from './attackboxes';
import type { InstanceService } from './instances';
import type { Logger } from './logger';
import type { ContainerRuntime, InstanceStateStore, PortPool } from './runtime';

export interface ReapReport {
  expired: string[];
  attackboxes: { expired: string[]; idle: string[] };
}

export interface ReconcileReport {
  orphans: string[];
  gone: string[];
  strayNetworks: number;
  leakedPorts: number;
  checks: string[];
  attackboxes: { orphans: string[]; gone: string[]; strayNetworks: number; attached: number };
}

/** Comma-separated v2 label, or the v1 single-port label. */
export function hostPortsOf(labels: Record<string, string>): number[] {
  const raw = labels[INSTANCE_LABELS.hostPorts] ?? labels[INSTANCE_LABELS.hostPort] ?? '';
  return raw
    .split(',')
    .map(Number)
    .filter((p) => Number.isInteger(p) && p > 0 && p <= 65535);
}

/**
 * Background maintenance (§13.4, §B4, §B5.3). The API owns the state hashes; the orchestrator
 * owns Docker. Containers and networks are grouped by their `flaghub.instanceId` label.
 *
 * - reap:      instances and attackboxes past their expiry (state hash, so extends count), and
 *              idle attackboxes, are removed and announced.
 * - reconcile: deployments without a state entry (orphans) are removed — except checker
 *              deployments, which have none and are removed only once past their own expiry;
 *              RUNNING entries without containers are announced `gone`; stray networks and
 *              leaked ports are freed; then the same for attackboxes.
 */
export class Maintenance {
  constructor(
    private readonly runtime: ContainerRuntime,
    private readonly ports: PortPool,
    private readonly state: InstanceStateStore,
    private readonly instances: InstanceService,
    private readonly attackboxes: AttackboxService,
    private readonly logger: Logger,
    private readonly opts: { attackboxIdleTimeoutMs: number },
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
    const attackboxes = await this.attackboxes.reap(this.opts.attackboxIdleTimeoutMs);
    return { expired, attackboxes };
  }

  async reconcile(): Promise<ReconcileReport> {
    const [state, containers] = await Promise.all([
      this.state.all(),
      this.runtime.listContainers(INSTANCE_LABELS.marker),
    ]);
    const idOf = (labels: Record<string, string>) => labels[INSTANCE_LABELS.id] ?? '';

    const checks: string[] = [];
    const orphans: string[] = [];
    for (const c of containers) {
      const id = idOf(c.labels);
      if (!id || state.has(id) || orphans.includes(id) || checks.includes(id)) continue;
      if (c.labels[INSTANCE_LABELS.check]) {
        const exp = Date.parse(c.labels[INSTANCE_LABELS.expiresAt] ?? '');
        if (Number.isFinite(exp) && exp > this.now()) continue; // a check still running
        checks.push(id);
        continue;
      }
      orphans.push(id);
    }
    for (const instanceId of checks) await this.instances.cleanup(instanceId);
    for (const instanceId of orphans) {
      await this.instances.cleanup(instanceId);
      await this.state.publishExpired({ instanceId, reason: 'orphan' });
    }

    const withContainer = new Set(containers.map((c) => idOf(c.labels)));
    // STARTING entries may legitimately have no container yet (job still queued): only RUNNING counts.
    const gone = [...state]
      .filter(([id, e]) => e.s === 'RUNNING' && !withContainer.has(id))
      .map(([id]) => id);
    for (const instanceId of gone) {
      await this.instances.cleanup(instanceId);
      await this.state.publishExpired({ instanceId, reason: 'gone' });
    }

    const alive = new Set(
      (await this.runtime.listContainers(INSTANCE_LABELS.marker)).map((c) => idOf(c.labels)),
    );
    let strayNetworks = 0;
    for (const n of await this.runtime.listNetworks(INSTANCE_LABELS.marker)) {
      const id = idOf(n.labels);
      if (!alive.has(id) && !state.has(id)) {
        await this.runtime.removeNetwork(n.id);
        strayNetworks += 1;
      }
    }

    let leakedPorts = 0;
    for (const [port, owner] of await this.ports.allocated()) {
      if (!alive.has(owner) && !state.has(owner) && (await this.ports.release(port, owner)))
        leakedPorts += 1;
    }

    const attackboxes = await this.attackboxes.reconcile();
    const report = { orphans, gone, strayNetworks, leakedPorts, checks, attackboxes };
    if (
      orphans.length ||
      gone.length ||
      strayNetworks ||
      leakedPorts ||
      checks.length ||
      attackboxes.orphans.length ||
      attackboxes.gone.length ||
      attackboxes.strayNetworks
    ) {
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
    for (const c of await this.runtime.listContainers(INSTANCE_LABELS.marker)) {
      for (const p of hostPortsOf(c.labels)) inUse.set(p, c.labels[INSTANCE_LABELS.id]!);
    }
    await this.ports.reset(inUse);
    return inUse.size;
  }
}
