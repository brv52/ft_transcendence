import { INSTANCE_LABELS } from '@flaghub/shared';
import Docker from 'dockerode';
import type { ContainerSpec, InstanceContainer, InstanceNetwork, InstanceRuntime } from './runtime';

const MARKER = { [INSTANCE_LABELS.marker]: 'true' };
const FILTER = JSON.stringify({ label: [`${INSTANCE_LABELS.marker}=true`] });

/** Capabilities kept after dropping ALL: enough for typical images that switch users at start. */
export const INSTANCE_CAPS = ['CHOWN', 'SETUID', 'SETGID', 'NET_BIND_SERVICE'];

/** "256m" → bytes. */
export function parseBytes(value: string): number {
  const m = /^(\d+)([kmg])$/i.exec(value);
  if (!m) throw new Error(`Invalid memory size: ${value}`);
  const mult = { k: 1024, m: 1024 ** 2, g: 1024 ** 3 }[m[2]!.toLowerCase() as 'k' | 'm' | 'g'];
  return Number(m[1]) * mult;
}

const isNotFound = (err: unknown) => (err as { statusCode?: number }).statusCode === 404;

/** `tcp://host:port` (socket proxy) or a unix socket path / `unix://` URL. */
export function dockerOptions(dockerHost: string): Docker.DockerOptions {
  if (dockerHost.startsWith('tcp://')) {
    const url = new URL(dockerHost.replace(/^tcp:/, 'http:'));
    return { host: url.hostname, port: Number(url.port || 2375), protocol: 'http' };
  }
  return { socketPath: dockerHost.replace(/^unix:\/\//, '') };
}

export const instanceResourceName = (instanceId: string) => `fh-inst-${instanceId}`;

export class DockerRuntime implements InstanceRuntime {
  constructor(private readonly docker: Docker) {}

  static fromHost(dockerHost: string): DockerRuntime {
    return new DockerRuntime(new Docker(dockerOptions(dockerHost)));
  }

  async ping(): Promise<void> {
    await this.docker.ping();
  }

  async imageExists(image: string): Promise<boolean> {
    try {
      await this.docker.getImage(image).inspect();
      return true;
    } catch (err) {
      if (isNotFound(err)) return false;
      throw err;
    }
  }

  /**
   * Per-instance bridge network. Without IP masquerade the instance cannot reach the internet;
   * without ICC containers on the bridge cannot talk to each other. Published ports still work.
   */
  async createNetwork(instanceId: string, blockEgress: boolean): Promise<string> {
    const net = await this.docker.createNetwork({
      Name: instanceResourceName(instanceId),
      Driver: 'bridge',
      Internal: false,
      CheckDuplicate: true,
      Labels: { ...MARKER, [INSTANCE_LABELS.id]: instanceId },
      Options: {
        'com.docker.network.bridge.enable_ip_masquerade': blockEgress ? 'false' : 'true',
        'com.docker.network.bridge.enable_icc': 'false',
      },
    });
    return net.id;
  }

  async createAndStartContainer(spec: ContainerSpec): Promise<string> {
    const portKey = `${spec.internalPort}/tcp`;
    const container = await this.docker.createContainer({
      name: instanceResourceName(spec.instanceId),
      Image: spec.image,
      Env: Object.entries(spec.env).map(([k, v]) => `${k}=${v}`),
      Labels: {
        ...MARKER,
        [INSTANCE_LABELS.id]: spec.instanceId,
        [INSTANCE_LABELS.expiresAt]: spec.expiresAt,
        [INSTANCE_LABELS.hostPort]: String(spec.hostPort),
      },
      ExposedPorts: { [portKey]: {} },
      HostConfig: {
        NetworkMode: spec.networkId,
        PortBindings: { [portKey]: [{ HostIp: '0.0.0.0', HostPort: String(spec.hostPort) }] },
        Memory: parseBytes(spec.limits.memory),
        MemorySwap: parseBytes(spec.limits.memory),
        NanoCpus: Math.round(spec.limits.cpus * 1e9),
        PidsLimit: spec.limits.pids,
        CapDrop: ['ALL'],
        CapAdd: INSTANCE_CAPS,
        SecurityOpt: ['no-new-privileges:true'],
        ReadonlyRootfs: spec.readonlyRootfs,
        Tmpfs: { '/tmp': 'rw,noexec,nosuid,size=16m' },
        RestartPolicy: { Name: 'no' },
        AutoRemove: false,
        Privileged: false,
      },
    });
    try {
      await container.start();
    } catch (err) {
      await this.removeContainer(container.id);
      throw err;
    }
    return container.id;
  }

  async removeContainer(id: string): Promise<void> {
    try {
      await this.docker.getContainer(id).remove({ force: true, v: true });
    } catch (err) {
      if (!isNotFound(err) && (err as { statusCode?: number }).statusCode !== 409) throw err;
    }
  }

  async removeNetwork(id: string): Promise<void> {
    try {
      await this.docker.getNetwork(id).remove();
    } catch (err) {
      if (!isNotFound(err)) throw err;
    }
  }

  async listContainers(): Promise<InstanceContainer[]> {
    const rows = await this.docker.listContainers({ all: true, filters: FILTER });
    return rows
      .filter((r) => r.Labels?.[INSTANCE_LABELS.id])
      .map((r) => {
        const port = Number(r.Labels[INSTANCE_LABELS.hostPort]);
        return {
          id: r.Id,
          instanceId: r.Labels[INSTANCE_LABELS.id]!,
          hostPort: Number.isInteger(port) && port > 0 ? port : null,
          running: r.State === 'running',
        };
      });
  }

  async listNetworks(): Promise<InstanceNetwork[]> {
    const rows = await this.docker.listNetworks({ filters: FILTER });
    return rows
      .filter((r) => r.Labels?.[INSTANCE_LABELS.id])
      .map((r) => ({ id: r.Id, instanceId: r.Labels![INSTANCE_LABELS.id]! }));
  }
}
