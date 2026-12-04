import { INSTANCES_QUEUE, type InstanceJob } from '@flaghub/shared';
import { type Job, Worker } from 'bullmq';
import { e2eEnv } from './e2e-env';

/**
 * Stands in for apps/orchestrator in API e2e tests: consumes the real `instances` queue and
 * answers like the orchestrator would, so the API's producer → QueueEvents → DB loop runs for real.
 */
export class FakeOrchestrator {
  readonly jobs: { id: string; data: InstanceJob }[] = [];
  mode: 'ok' | 'fail' = 'ok';
  /** Images the fake Docker host has (inspect/images RPC jobs). */
  images = new Set<string>();
  /** When false, RPC jobs (inspect/images) are never answered, as if the orchestrator hung. */
  answerRpc = true;
  failReason = 'NOT_READY: port did not accept connections in time';
  private nextPort = 42000;
  private readonly worker: Worker;

  constructor() {
    const env = e2eEnv();
    this.worker = new Worker(INSTANCES_QUEUE, (job: Job) => this.process(job), {
      connection: {
        host: env.REDIS_HOST,
        port: Number(env.REDIS_PORT),
        maxRetriesPerRequest: null,
      },
      concurrency: 5,
    });
  }

  private async process(job: Job) {
    const data = job.data as InstanceJob;
    this.jobs.push({ id: job.id!, data });
    if (data.kind === 'inspect' || data.kind === 'images') {
      if (!this.answerRpc) await new Promise((r) => setTimeout(r, 10_000));
      return data.kind === 'inspect'
        ? {
            ok: true,
            kind: 'inspect',
            images: Object.fromEntries(data.images.map((i) => [i, this.images.has(i)])),
          }
        : { ok: true, kind: 'images', images: [...this.images] };
    }
    if (data.kind === 'stop')
      return { ok: true, kind: 'stop', instanceId: data.instanceId, stopped: true };
    if (data.kind === 'attackbox:stop')
      return { ok: true, kind: 'attackbox:stop', attackboxId: data.attackboxId, stopped: true };
    if (data.kind === 'attackbox:start') {
      if (this.mode === 'fail') throw new Error(this.failReason);
      return {
        ok: true,
        kind: 'attackbox:start',
        attackboxId: data.attackboxId,
        containerId: `abx-${data.attackboxId.slice(0, 8)}`,
        ips: [{ network: `fh-term-${data.teamId}`, ip: '172.30.0.2' }],
      };
    }
    if (this.mode === 'fail') throw new Error(this.failReason);
    const id = data.instanceId;
    return {
      ok: true,
      kind: 'start',
      instanceId: id,
      containers: data.deploy.hosts.map((h) => ({
        hostName: h.name,
        containerId: `ctr-${id.slice(0, 8)}-${h.name}`,
      })),
      networks: data.deploy.networks.map((n) => `net-${id.slice(0, 8)}-${n}`),
      endpoints: data.deploy.hosts.flatMap((h) =>
        h.expose.map((e) => ({
          hostName: h.name,
          port: this.nextPort++,
          internalPort: e.port,
          protocol: e.protocol,
          label: e.label,
          ...(e.user ? { user: e.user } : {}),
        })),
      ),
    };
  }

  startJob(instanceId: string) {
    return this.jobs.find((j) => j.data.kind === 'start' && j.data.instanceId === instanceId)
      ?.data as Extract<InstanceJob, { kind: 'start' }> | undefined;
  }

  stopJobs(instanceId: string) {
    return this.jobs.filter((j) => j.data.kind === 'stop' && j.data.instanceId === instanceId);
  }

  pause() {
    return this.worker.pause();
  }

  resume() {
    this.worker.resume();
  }

  reset() {
    this.jobs.length = 0;
    this.mode = 'ok';
    this.answerRpc = true;
    this.images.clear();
  }

  close() {
    return this.worker.close();
  }
}

/** Polls until `check` returns a truthy value (DB transitions happen asynchronously). */
export async function eventually<T>(
  check: () => Promise<T | null | undefined | false>,
  timeoutMs = 5000,
): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const v = await check();
    if (v) return v;
    if (Date.now() > deadline) throw new Error('condition not met in time');
    await new Promise((r) => setTimeout(r, 50));
  }
}
