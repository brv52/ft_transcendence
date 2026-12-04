import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import Docker from 'dockerode';
import pino from 'pino';
import type Redis from 'ioredis';
import { parse as parseYaml } from 'yaml';
import { DockerRuntime } from '../../src/docker-runtime';
import { INSTANCE_LABELS } from '@flaghub/shared';
import { InstanceService } from '../../src/instances';
import { RedisPortPool } from '../../src/ports';
import { waitForPort } from '../../src/probe';
import { detectSandbox } from '../../src/profiles';
import { buildTestImage, docker, newId, purge, redis, TEST_IMAGE } from './helpers';

/**
 * Runs the orchestrator through the real docker-socket-proxy configured exactly as in
 * docker-compose.yml: everything it needs must pass, dangerous endpoints must be refused.
 */
const compose = parseYaml(
  readFileSync(join(__dirname, '../../../../docker-compose.yml'), 'utf8'),
) as {
  services: { 'docker-proxy': { image: string; environment: Record<string, number | string> } };
};
const proxyService = compose.services['docker-proxy'];

describe('Orchestrator through the docker-socket-proxy (compose permissions)', () => {
  let host: Docker;
  let r: Redis;
  let proxyId: string;
  let proxied: Docker;
  let proxyUrl: string;
  let runtime: DockerRuntime;
  const created: string[] = [];

  beforeAll(async () => {
    buildTestImage();
    host = docker();
    r = redis(9);
    await r.flushdb();
    const env = Object.entries(proxyService.environment).map(([k, v]) => `${k}=${v}`);
    await new Promise<void>((resolve, reject) =>
      host.pull(proxyService.image, (err: Error | null, stream: NodeJS.ReadableStream) =>
        err ? reject(err) : host.modem.followProgress(stream, (e) => (e ? reject(e) : resolve())),
      ),
    );
    const proxy = await host.createContainer({
      Image: proxyService.image,
      Env: env,
      Labels: { 'flaghub.test': 'proxy' },
      HostConfig: {
        Binds: ['/var/run/docker.sock:/var/run/docker.sock:ro'],
        PortBindings: { '2375/tcp': [{ HostIp: '127.0.0.1', HostPort: '' }] },
      },
      ExposedPorts: { '2375/tcp': {} },
    });
    await proxy.start();
    proxyId = proxy.id;
    const port = Number((await proxy.inspect()).NetworkSettings.Ports['2375/tcp']![0]!.HostPort);
    await waitForPort('127.0.0.1', port, 15_000);
    runtime = DockerRuntime.fromHost(`tcp://127.0.0.1:${port}`);
    proxied = new Docker({ host: '127.0.0.1', port, protocol: 'http' });
    proxyUrl = `http://127.0.0.1:${port}`;
    // haproxy accepts before the backend is ready: wait for a real answer
    for (let i = 0; i < 50; i++) {
      try {
        await runtime.ping();
        break;
      } catch {
        await new Promise((res) => setTimeout(res, 200));
      }
    }
  });

  afterAll(async () => {
    await purge(host, created);
    if (proxyId) await host.getContainer(proxyId).remove({ force: true });
    await r.flushdb();
    r.disconnect();
  });

  it('allows the full lifecycle: images, networks (connect/disconnect), containers, logs, info', async () => {
    const ports = new RedisPortPool(r, [41300, 41301]);
    await ports.reset(new Map());
    const profiles = {
      sandbox: detectSandbox(await runtime.runtimes(), 'auto'),
      machine: { memory: '64m', cpus: 0.25, pids: 64 },
      attackbox: { memory: '64m', cpus: 0.25, pids: 64 },
    };
    const svc = new InstanceService(
      runtime,
      ports,
      {
        blockEgress: true,
        probeHost: '127.0.0.1',
        readyTimeoutMs: 15_000,
        labReadyTimeoutMs: 15_000,
        profiles,
        waitForPort,
      },
      pino({ level: 'silent' }),
    );
    const id = newId();
    created.push(id);
    const host = (name: string, entry: boolean, networks: string[]) => ({
      name,
      image: TEST_IMAGE,
      networks,
      entry,
      security: 'strict' as const,
      readonlyRootfs: true,
      expose: entry ? [{ port: 8080, protocol: 'tcp' as const, label: 'TCP' }] : [],
    });
    const res = await svc.start({
      kind: 'start',
      instanceId: id,
      teamId: newId(),
      slug: 'proxy-test',
      deploy: {
        kind: 'lab',
        security: 'strict',
        ttl: null,
        attackbox: true,
        networks: ['dmz', 'internal'],
        attackboxNetworks: ['dmz'],
        hosts: [host('web', true, ['dmz', 'internal']), host('db', false, ['internal'])],
      },
      env: { FLAG: 'FLAG{proxy}' },
      expiresAt: new Date(Date.now() + 60_000).toISOString(),
      limits: { memory: '64m', cpus: 0.25, pids: 64 },
    });
    expect(res.containers).toHaveLength(2);
    expect(await runtime.listImages('flaghub/chal-')).toContain(TEST_IMAGE);
    expect(await runtime.logs(res.containers[0]!.containerId, 1000)).toBe('');
    await svc.stop(id);
    const left = await runtime.listContainers(INSTANCE_LABELS.marker);
    expect(left.map((c) => c.labels[INSTANCE_LABELS.id])).not.toContain(id);
    expect(res.endpoints[0]!.port).toBeGreaterThan(0);
  });

  it('refuses running commands, volumes and builds (no shell, no host data)', async () => {
    const control = await host.createContainer({
      Image: TEST_IMAGE,
      Cmd: ['sleep', '30'],
      Labels: { 'flaghub.test': 'control' },
    });
    try {
      await control.start();
      const base = proxyUrl;
      // Creating an exec falls under CONTAINERS+POST and is inert; *starting* it is what runs a
      // command, and that endpoint (EXEC=0) must be refused.
      const exec = await proxied.getContainer(control.id).exec({ Cmd: ['id'], AttachStdout: true });
      const start = await fetch(`${base}/exec/${exec.id}/start`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ Detach: true }),
      });
      expect(start.status).toBe(403);
      expect((await fetch(`${base}/volumes`)).status).toBe(403);
      expect((await fetch(`${base}/build`, { method: 'POST' })).status).toBe(403);
      expect((await fetch(`${base}/secrets`)).status).toBe(403);
    } finally {
      await control.remove({ force: true });
    }
  });
});
