import { randomBytes } from 'node:crypto';
import {
  ATTACKBOX_LABELS,
  ATTACKBOX_USER,
  attackboxContainerName,
  type AttackboxIpResult,
  type AttackboxStartJob,
  type AttackboxStartResult,
  type AttackboxStopResult,
  INSTANCE_LABELS,
  terminalBasePath,
  terminalNetworkName,
  TTYD_PORT,
} from '@flaghub/shared';
import type { InstanceHooks } from './instances';
import type { Logger } from './logger';
import { type ProfileConfig, profileFor } from './profiles';
import type { AttackboxStore, ContainerRuntime, ManagedContainer, ManagedNetwork } from './runtime';

export class AttackboxError extends Error {
  constructor(
    readonly code: 'IMAGE_NOT_FOUND' | 'NOT_READY',
    message: string,
  ) {
    super(`${code}: ${message}`);
  }
}

export interface AttackboxServiceOptions {
  image: string;
  profiles: ProfileConfig;
  /** Upper bound for the gateway target record (the API caps the lifetime anyway). */
  maxTtlSec: number;
  now?: () => number;
}

const ABX = ATTACKBOX_LABELS.marker;

/** ttyd basic-auth password: random per attackbox, only ever in Redis and the container env. */
export const ttydPassword = () => randomBytes(18).toString('base64url');

/**
 * Attackboxes, orchestrator side (§B5.3): a sandboxed container on the team terminal network
 * (shared with the terminal gateway only) plus the attachable networks of every running
 * deployment of the team. The gateway target record lives in Redis.
 */
export class AttackboxService implements InstanceHooks {
  private readonly now: () => number;

  constructor(
    private readonly runtime: ContainerRuntime,
    private readonly store: AttackboxStore,
    private readonly opts: AttackboxServiceOptions,
    private readonly logger: Logger,
  ) {
    this.now = opts.now ?? Date.now;
  }

  async boxes(): Promise<ManagedContainer[]> {
    return this.runtime.listContainers(ABX);
  }

  private async boxOf(attackboxId: string): Promise<ManagedContainer[]> {
    return (await this.boxes()).filter((c) => c.labels[ATTACKBOX_LABELS.id] === attackboxId);
  }

  // ---- Networks -------------------------------------------------------------------------------

  private async terminalNetwork(teamId: string): Promise<string> {
    const name = terminalNetworkName(teamId);
    const existing = (await this.runtime.listNetworks(ATTACKBOX_LABELS.terminal)).find(
      (n) => n.name === name,
    );
    if (existing) return existing.id;
    return this.runtime.createNetwork({
      name,
      internal: true,
      blockEgress: true,
      labels: { [ATTACKBOX_LABELS.terminal]: 'true', [ATTACKBOX_LABELS.teamId]: teamId },
    });
  }

  /** The gateway joins every terminal network (and nothing else does besides the box). */
  private async joinGateway(networkId: string): Promise<void> {
    const gateways = await this.runtime.listContainers(ATTACKBOX_LABELS.gateway);
    if (gateways.length === 0) this.logger.warn('No terminal-gateway container found');
    for (const g of gateways) await this.runtime.connect(networkId, g.id);
  }

  /** Attachable networks of the team's deployments (never checker deployments). */
  private async attachable(teamId: string): Promise<ManagedNetwork[]> {
    return (await this.runtime.listNetworks(INSTANCE_LABELS.attachable)).filter(
      (n) =>
        n.labels[INSTANCE_LABELS.teamId] === teamId &&
        n.labels[INSTANCE_LABELS.attachable] === 'true' &&
        !n.labels[INSTANCE_LABELS.check],
    );
  }

  private async ips(c: ManagedContainer): Promise<AttackboxIpResult[]> {
    const nets = new Map(
      (await this.runtime.listNetworks(INSTANCE_LABELS.marker)).map((n) => [n.name, n]),
    );
    return Object.entries(c.networks)
      .filter(([, ip]) => ip)
      .map(([network, ip]) => {
        const n = nets.get(network);
        return n
          ? {
              network,
              ip,
              instanceId: n.labels[INSTANCE_LABELS.id],
              net: n.labels[INSTANCE_LABELS.net],
            }
          : { network, ip };
      })
      .sort(
        (a, b) =>
          Number(!!a.instanceId) - Number(!!b.instanceId) || a.network.localeCompare(b.network),
      );
  }

  /** Joins the box to every attachable network of its team; true when anything changed. */
  private async attach(box: ManagedContainer): Promise<boolean> {
    const teamId = box.labels[ATTACKBOX_LABELS.teamId]!;
    let changed = false;
    for (const n of await this.attachable(teamId)) {
      if (n.name in box.networks) continue;
      await this.runtime.connect(n.id, box.id);
      changed = true;
    }
    return changed;
  }

  private async announce(box: ManagedContainer): Promise<void> {
    const fresh = await this.runtime.inspectContainer(box.id);
    if (!fresh) return;
    await this.store.publishUpdated({
      attackboxId: box.labels[ATTACKBOX_LABELS.id]!,
      ips: await this.ips(fresh),
    });
  }

  // ---- Jobs -----------------------------------------------------------------------------------

  async start(job: AttackboxStartJob): Promise<AttackboxStartResult> {
    const { attackboxId, teamId } = job;
    await this.cleanup(attackboxId, false);
    if (!(await this.runtime.imageExists(this.opts.image)))
      throw new AttackboxError('IMAGE_NOT_FOUND', `${this.opts.image} is not built on this host`);
    try {
      const term = await this.terminalNetwork(teamId);
      await this.joinGateway(term);
      const password = ttydPassword();
      const containerId = await this.runtime.createContainer({
        name: attackboxContainerName(attackboxId),
        image: this.opts.image,
        hostname: 'attackbox',
        labels: {
          [ABX]: 'true',
          [ATTACKBOX_LABELS.id]: attackboxId,
          [ATTACKBOX_LABELS.teamId]: teamId,
          [ATTACKBOX_LABELS.expiresAt]: job.expiresAt,
        },
        env: {
          TTYD_USER: ATTACKBOX_USER,
          TTYD_PASSWORD: password,
          TTYD_BASE: terminalBasePath(attackboxId),
          TTYD_PORT: String(TTYD_PORT),
        },
        network: { id: term, aliases: ['attackbox'] },
        ports: [],
        profile: profileFor('attackbox', this.opts.profiles, this.opts.profiles.attackbox),
        readonlyRootfs: false,
      });
      await this.runtime.startContainer(containerId);
      let box = await this.runtime.inspectContainer(containerId);
      if (!box?.running) throw new AttackboxError('NOT_READY', 'the attackbox exited at start');
      await this.attach(box);
      box = (await this.runtime.inspectContainer(containerId))!;
      const ip = box.networks[terminalNetworkName(teamId)];
      if (!ip) throw new AttackboxError('NOT_READY', 'no address on the terminal network');
      const ttl = Math.max(
        60,
        Math.min(
          this.opts.maxTtlSec,
          Math.ceil((Date.parse(job.expiresAt) - this.now()) / 1000) + 300,
        ),
      );
      await this.store.setTarget(
        attackboxId,
        { teamId, ip, port: TTYD_PORT, user: ATTACKBOX_USER, password },
        ttl,
      );
      await this.store.touch(attackboxId, this.now());
      this.logger.info({ attackboxId, teamId }, 'Attackbox running');
      return {
        ok: true,
        kind: 'attackbox:start',
        attackboxId,
        containerId,
        ips: await this.ips(box),
      };
    } catch (err) {
      this.logger.warn({ attackboxId, err: String(err) }, 'Attackbox start failed; rolling back');
      await this.cleanup(attackboxId);
      throw err;
    }
  }

  async stop(attackboxId: string): Promise<AttackboxStopResult> {
    await this.cleanup(attackboxId);
    return { ok: true, kind: 'attackbox:stop', attackboxId, stopped: true };
  }

  /**
   * Removes the container and the Redis records; the team terminal network goes with the last box
   * of the team (the gateway is disconnected by the network removal).
   */
  async cleanup(attackboxId: string, dropNetwork = true): Promise<void> {
    const mine = await this.boxOf(attackboxId);
    for (const c of mine) await this.runtime.removeContainer(c.id);
    await this.store.clear(attackboxId);
    if (!dropNetwork) return;
    for (const teamId of new Set(mine.map((c) => c.labels[ATTACKBOX_LABELS.teamId]!)))
      await this.dropTerminalNetworkIfUnused(teamId);
  }

  private async dropTerminalNetworkIfUnused(teamId: string): Promise<boolean> {
    const used = (await this.boxes()).some((c) => c.labels[ATTACKBOX_LABELS.teamId] === teamId);
    if (used) return false;
    const name = terminalNetworkName(teamId);
    let removed = false;
    for (const n of await this.runtime.listNetworks(ATTACKBOX_LABELS.terminal)) {
      if (n.name !== name) continue;
      await this.runtime.removeNetwork(n.id);
      removed = true;
    }
    return removed;
  }

  // ---- InstanceHooks --------------------------------------------------------------------------

  async started(teamId: string): Promise<void> {
    for (const box of await this.boxes()) {
      if (box.labels[ATTACKBOX_LABELS.teamId] !== teamId || !box.running) continue;
      if (await this.attach(box)) await this.announce(box);
    }
  }

  async detached(containerIds: string[]): Promise<void> {
    const ids = new Set(containerIds);
    for (const box of await this.boxes()) if (ids.has(box.id)) await this.announce(box);
  }

  // ---- Maintenance ----------------------------------------------------------------------------

  /** Expired (state hash, so extends count) and idle boxes; returns what was removed. */
  async reap(idleTimeoutMs: number): Promise<{ expired: string[]; idle: string[] }> {
    const expired: string[] = [];
    const idle: string[] = [];
    const now = this.now();
    for (const [id, entry] of await this.store.all()) {
      if (entry.e <= now) {
        await this.cleanup(id);
        await this.store.publishExpired({ attackboxId: id, reason: 'expired' });
        expired.push(id);
        continue;
      }
      if (entry.s !== 'RUNNING') continue;
      const { sessions, lastActive } = await this.store.activity(id);
      if (sessions > 0) continue;
      if (lastActive === null) {
        await this.store.touch(id, now); // first sighting: start the idle clock
        continue;
      }
      if (now - lastActive >= idleTimeoutMs) {
        await this.cleanup(id);
        await this.store.publishExpired({ attackboxId: id, reason: 'idle' });
        idle.push(id);
      }
    }
    if (expired.length || idle.length) this.logger.info({ expired, idle }, 'Reaped attackboxes');
    return { expired, idle };
  }

  /**
   * Boxes without a state entry (orphans), RUNNING entries without a box (gone), terminal networks
   * without a box, and attachments missed by a race between a box and an instance start.
   */
  async reconcile(): Promise<{
    orphans: string[];
    gone: string[];
    strayNetworks: number;
    attached: number;
  }> {
    const [state, boxes] = await Promise.all([this.store.all(), this.boxes()]);
    const orphans = [
      ...new Set(
        boxes.map((b) => b.labels[ATTACKBOX_LABELS.id]!).filter((id) => id && !state.has(id)),
      ),
    ];
    for (const id of orphans) {
      await this.cleanup(id);
      await this.store.publishExpired({ attackboxId: id, reason: 'orphan' });
    }
    const present = new Set(boxes.map((b) => b.labels[ATTACKBOX_LABELS.id]));
    const gone = [...state]
      .filter(([id, e]) => e.s === 'RUNNING' && !present.has(id))
      .map(([id]) => id);
    for (const id of gone) {
      await this.cleanup(id);
      await this.store.publishExpired({ attackboxId: id, reason: 'gone' });
    }
    let strayNetworks = 0;
    for (const n of await this.runtime.listNetworks(ATTACKBOX_LABELS.terminal)) {
      const teamId = n.labels[ATTACKBOX_LABELS.teamId];
      if (teamId && (await this.dropTerminalNetworkIfUnused(teamId))) strayNetworks += 1;
    }
    let attached = 0;
    for (const box of await this.boxes()) {
      if (!box.running) continue;
      const teamId = box.labels[ATTACKBOX_LABELS.teamId]!;
      const term = (await this.runtime.listNetworks(ATTACKBOX_LABELS.terminal)).find(
        (n) => n.name === terminalNetworkName(teamId),
      );
      if (term) await this.joinGateway(term.id);
      if (await this.attach(box)) {
        attached += 1;
        await this.announce(box);
      }
    }
    return { orphans, gone, strayNetworks, attached };
  }
}
