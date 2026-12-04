import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { INSTANCE_LABELS } from '@flaghub/shared';
import Docker from 'dockerode';
import Redis from 'ioredis';

/** Dedicated Redis DBs (one per suite) so suites never touch each other or the API e2e data (db 0). */
export const redis = (db = 7) =>
  new Redis({
    host: process.env.TEST_REDIS_HOST ?? '127.0.0.1',
    port: Number(process.env.TEST_REDIS_PORT ?? 56379),
    db,
    maxRetriesPerRequest: 1,
  });

export const DOCKER_HOST = process.env.DOCKER_HOST ?? 'unix:///var/run/docker.sock';
export const docker = () =>
  new Docker(DOCKER_HOST.startsWith('unix://') ? { socketPath: DOCKER_HOST.slice(7) } : {});

/** Tiny instance image: non-root, answers "ok" on 8080, has busybox nc/wget for egress checks. */
export const TEST_IMAGE = 'flaghub/chal-orchtest:latest';
export function buildTestImage(): void {
  const dockerfile = [
    'FROM alpine:3.20',
    'RUN adduser -D -H -u 10001 ctf',
    'USER ctf',
    'EXPOSE 8080',
    'CMD ["sh", "-c", "while true; do echo ok | nc -l -p 8080; done"]',
  ].join('\n');
  execFileSync('docker', ['build', '-q', '-t', TEST_IMAGE, '-'], {
    input: dockerfile,
    stdio: ['pipe', 'ignore', 'inherit'],
  });
}

export const newId = () => randomUUID();

/** Removes every instance container/network created with one of `ids` (never touches others). */
export async function purge(d: Docker, ids: string[]): Promise<void> {
  const filters = JSON.stringify({ label: [`${INSTANCE_LABELS.marker}=true`] });
  for (const c of await d.listContainers({ all: true, filters })) {
    if (ids.includes(c.Labels[INSTANCE_LABELS.id] ?? ''))
      await d.getContainer(c.Id).remove({ force: true });
  }
  for (const n of await d.listNetworks({ filters })) {
    if (ids.includes(n.Labels?.[INSTANCE_LABELS.id] ?? '')) await d.getNetwork(n.Id).remove();
  }
}

/** Runs a command inside a container through the host socket (exec is disabled on the proxy). */
export async function execIn(d: Docker, containerId: string, cmd: string[]): Promise<number> {
  const exec = await d
    .getContainer(containerId)
    .exec({ Cmd: cmd, AttachStdout: true, AttachStderr: true });
  const stream = await exec.start({});
  await new Promise<void>((resolve) => {
    stream.on('end', resolve);
    stream.on('close', resolve);
    stream.resume();
  });
  return (await exec.inspect()).ExitCode ?? -1;
}
