import Docker from 'dockerode';
import type {
  ContainerRuntime,
  ContainerSpec,
  ManagedContainer,
  ManagedNetwork,
  NetworkSpec,
} from './runtime';

/** "256m" → bytes. */
export function parseBytes(value: string): number {
  const m = /^(\d+)([kmg])$/i.exec(value);
  if (!m) throw new Error(`Invalid memory size: ${value}`);
  const mult = { k: 1024, m: 1024 ** 2, g: 1024 ** 3 }[m[2]!.toLowerCase() as 'k' | 'm' | 'g'];
  return Number(m[1]) * mult;
}

const status = (err: unknown) => (err as { statusCode?: number }).statusCode;
const isNotFound = (err: unknown) => status(err) === 404;
const labelFilter = (marker: string) => JSON.stringify({ label: [marker] });

/** `tcp://host:port` (socket proxy) or a unix socket path / `unix://` URL. */
export function dockerOptions(dockerHost: string): Docker.DockerOptions {
  if (dockerHost.startsWith('tcp://')) {
    const url = new URL(dockerHost.replace(/^tcp:/, 'http:'));
    return { host: url.hostname, port: Number(url.port || 2375), protocol: 'http' };
  }
  return { socketPath: dockerHost.replace(/^unix:\/\//, '') };
}

/** Docker's multiplexed log stream (8-byte frame headers) → text; plain text passes through. */
export function demuxLogs(buf: Buffer): string {
  const out: Buffer[] = [];
  let i = 0;
  while (i + 8 <= buf.length) {
    const type = buf[i]!;
    if (type > 2 || buf[i + 1] !== 0 || buf[i + 2] !== 0 || buf[i + 3] !== 0)
      return buf.toString('utf8');
    const len = buf.readUInt32BE(i + 4);
    out.push(buf.subarray(i + 8, i + 8 + len));
    i += 8 + len;
  }
  if (i < buf.length && out.length === 0) return buf.toString('utf8');
  return Buffer.concat(out).toString('utf8');
}

/** The HostConfig/create options of a container spec (pure, unit-tested). */
export function containerCreateOptions(spec: ContainerSpec): Docker.ContainerCreateOptions {
  const p = spec.profile;
  const ports = Object.fromEntries(spec.ports.map((x) => [`${x.internal}/tcp`, {}]));
  const bindings = Object.fromEntries(
    spec.ports.map((x) => [`${x.internal}/tcp`, [{ HostIp: '0.0.0.0', HostPort: String(x.host) }]]),
  );
  const memory = parseBytes(p.limits.memory);
  return {
    name: spec.name,
    Image: spec.image,
    Hostname: spec.hostname,
    Env: Object.entries(spec.env).map(([k, v]) => `${k}=${v}`),
    Labels: spec.labels,
    ...(spec.entrypoint ? { Entrypoint: spec.entrypoint } : {}),
    ...(spec.cmd ? { Cmd: spec.cmd } : {}),
    ExposedPorts: ports,
    HostConfig: {
      NetworkMode: spec.network.id,
      PortBindings: bindings,
      Memory: memory,
      MemorySwap: memory,
      NanoCpus: Math.round(p.limits.cpus * 1e9),
      PidsLimit: p.limits.pids,
      CapDrop: ['ALL'],
      CapAdd: p.capAdd,
      SecurityOpt: p.noNewPrivileges ? ['no-new-privileges:true'] : [],
      ReadonlyRootfs: p.allowReadonlyRootfs && spec.readonlyRootfs,
      Tmpfs: { '/tmp': p.tmpfs },
      ...(p.runtime ? { Runtime: p.runtime } : {}),
      RestartPolicy: { Name: 'no' },
      AutoRemove: false,
      Privileged: false,
    },
    NetworkingConfig: {
      EndpointsConfig: { [spec.network.id]: { Aliases: spec.network.aliases } },
    },
  };
}

export function networkCreateOptions(spec: NetworkSpec): Docker.NetworkCreateOptions {
  return {
    Name: spec.name,
    Driver: 'bridge',
    Internal: spec.internal,
    CheckDuplicate: true,
    Labels: spec.labels,
    Options: {
      'com.docker.network.bridge.enable_ip_masquerade': spec.blockEgress ? 'false' : 'true',
      // Hosts of one deployment talk to each other (and to the team attackbox).
      'com.docker.network.bridge.enable_icc': 'true',
    },
  };
}

type ContainerInfo = Docker.ContainerInfo | Docker.ContainerInspectInfo;

function toManaged(c: ContainerInfo): ManagedContainer {
  const nets = ('NetworkSettings' in c ? c.NetworkSettings?.Networks : undefined) ?? {};
  const isInspect = 'Config' in c;
  return {
    id: c.Id,
    name: (isInspect ? c.Name : ((c as Docker.ContainerInfo).Names?.[0] ?? '')).replace(/^\//, ''),
    labels: (isInspect ? c.Config.Labels : (c as Docker.ContainerInfo).Labels) ?? {},
    running: isInspect ? c.State.Running : (c as Docker.ContainerInfo).State === 'running',
    networks: Object.fromEntries(
      Object.entries(nets).map(([name, n]) => [
        name,
        (n as { IPAddress?: string }).IPAddress ?? '',
      ]),
    ),
  };
}

export class DockerRuntime implements ContainerRuntime {
  constructor(private readonly docker: Docker) {}

  static fromHost(dockerHost: string): DockerRuntime {
    return new DockerRuntime(new Docker(dockerOptions(dockerHost)));
  }

  async ping(): Promise<void> {
    await this.docker.ping();
  }

  async runtimes(): Promise<string[]> {
    const info = (await this.docker.info()) as { Runtimes?: Record<string, unknown> };
    return Object.keys(info.Runtimes ?? {});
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

  async listImages(prefix: string): Promise<string[]> {
    const rows = await this.docker.listImages();
    return [
      ...new Set(
        rows
          .flatMap((r) => r.RepoTags ?? [])
          .filter((t) => t.startsWith(prefix) && !t.endsWith(':<none>')),
      ),
    ].sort();
  }

  async createNetwork(spec: NetworkSpec): Promise<string> {
    return (await this.docker.createNetwork(networkCreateOptions(spec))).id;
  }

  async removeNetwork(id: string): Promise<string[]> {
    const net = this.docker.getNetwork(id);
    let attached: string[] = [];
    try {
      const info = (await net.inspect()) as { Containers?: Record<string, unknown> };
      attached = Object.keys(info.Containers ?? {});
      for (const c of attached) await this.disconnect(id, c);
      await net.remove();
    } catch (err) {
      if (!isNotFound(err)) throw err;
    }
    return attached;
  }

  async createContainer(spec: ContainerSpec): Promise<string> {
    return (await this.docker.createContainer(containerCreateOptions(spec))).id;
  }

  async connect(networkId: string, containerId: string, aliases?: string[]): Promise<void> {
    try {
      await this.docker.getNetwork(networkId).connect({
        Container: containerId,
        ...(aliases ? { EndpointConfig: { Aliases: aliases } } : {}),
      });
    } catch (err) {
      // 403 "endpoint already exists" (some daemons answer 409/400): already connected.
      if (![403, 409].includes(status(err) ?? 0) && !/already exists/i.test(String(err))) throw err;
    }
  }

  async disconnect(networkId: string, containerId: string): Promise<void> {
    try {
      await this.docker.getNetwork(networkId).disconnect({ Container: containerId, Force: true });
    } catch (err) {
      if (![403, 404, 409, 500].includes(status(err) ?? 0)) throw err;
    }
  }

  async startContainer(id: string): Promise<void> {
    await this.docker.getContainer(id).start();
  }

  async removeContainer(id: string): Promise<void> {
    try {
      await this.docker.getContainer(id).remove({ force: true, v: true });
    } catch (err) {
      if (!isNotFound(err) && status(err) !== 409) throw err;
    }
  }

  async inspectContainer(id: string): Promise<ManagedContainer | null> {
    try {
      return toManaged(await this.docker.getContainer(id).inspect());
    } catch (err) {
      if (isNotFound(err)) return null;
      throw err;
    }
  }

  async listContainers(marker: string): Promise<ManagedContainer[]> {
    const rows = await this.docker.listContainers({ all: true, filters: labelFilter(marker) });
    return rows.map(toManaged);
  }

  async listNetworks(marker: string): Promise<ManagedNetwork[]> {
    const rows = await this.docker.listNetworks({ filters: labelFilter(marker) });
    return rows.map((r) => ({ id: r.Id, name: r.Name, labels: r.Labels ?? {} }));
  }

  async waitContainer(id: string, timeoutMs: number): Promise<number | null> {
    let timer: NodeJS.Timeout | undefined;
    const timeout = new Promise<null>((resolve) => {
      timer = setTimeout(() => resolve(null), timeoutMs);
    });
    try {
      const done = this.docker
        .getContainer(id)
        .wait()
        .then((r: { StatusCode: number }) => r.StatusCode);
      return await Promise.race([done, timeout]);
    } finally {
      clearTimeout(timer);
    }
  }

  async logs(id: string, maxBytes: number): Promise<string> {
    const raw = (await this.docker
      .getContainer(id)
      .logs({ stdout: true, stderr: true, follow: false })) as unknown as Buffer;
    const text = demuxLogs(Buffer.isBuffer(raw) ? raw : Buffer.from(String(raw)));
    return text.length > maxBytes ? text.slice(-maxBytes) : text;
  }
}
