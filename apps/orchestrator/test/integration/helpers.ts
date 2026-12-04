import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { ATTACKBOX_LABELS, INSTANCE_LABELS } from '@flaghub/shared';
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

/**
 * Stand-in attackbox: the real entrypoint contract (run "$@" when given, else the terminal on
 * $TTYD_PORT) with busybox tools, and a `python3` shim so a shell "solve.py" exercises the checker.
 */
export const TEST_ATTACKBOX = 'flaghub/attackbox:orchtest';
export function buildTestAttackbox(): void {
  const dockerfile = [
    'FROM alpine:3.20',
    'RUN adduser -D -u 10002 hacker',
    `RUN printf '#!/bin/sh\\nexec sh "$@"\\n' > /usr/local/bin/python3 && chmod +x /usr/local/bin/python3`,
    `RUN printf '#!/bin/sh\\nif [ $# -gt 0 ]; then exec "$@"; fi\\nwhile true; do echo ttyd | nc -l -p "\${TTYD_PORT:-7681}"; done\\n' > /entrypoint && chmod +x /entrypoint`,
    'USER hacker',
    'ENTRYPOINT ["/entrypoint"]',
  ].join('\n');
  execFileSync('docker', ['build', '-q', '-t', TEST_ATTACKBOX, '-'], {
    input: dockerfile,
    stdio: ['pipe', 'ignore', 'inherit'],
  });
}

export const newId = () => randomUUID();

/**
 * Removes every container/network created for one of `ids` (instance, attackbox or team ids;
 * never touches anything else).
 */
export async function purge(d: Docker, ids: string[]): Promise<void> {
  const keys = [
    INSTANCE_LABELS.id,
    ATTACKBOX_LABELS.id,
    INSTANCE_LABELS.teamId,
    'flaghub.test.owner',
  ];
  const mine = (labels: Record<string, string> | undefined) =>
    keys.some((k) => ids.includes(labels?.[k] ?? ''));
  for (const c of await d.listContainers({ all: true })) {
    if (mine(c.Labels)) await d.getContainer(c.Id).remove({ force: true });
  }
  for (const n of await d.listNetworks()) {
    if (!mine(n.Labels)) continue;
    const info = (await d.getNetwork(n.Id).inspect()) as { Containers?: Record<string, unknown> };
    for (const c of Object.keys(info.Containers ?? {}))
      await d
        .getNetwork(n.Id)
        .disconnect({ Container: c, Force: true })
        .catch(() => undefined);
    await d.getNetwork(n.Id).remove();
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
