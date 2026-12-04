import {
  Inject,
  Injectable,
  Logger,
  type OnModuleDestroy,
  type OnModuleInit,
} from '@nestjs/common';
import {
  encodeInstanceState,
  INSTANCE_KEYS,
  InstanceExpiredEvent,
  type InstanceJobResult,
  instanceJobId,
} from '@flaghub/shared';
import type { Prisma } from '@prisma/client';
import type { Queue, QueueEvents } from 'bullmq';
import type Redis from 'ioredis';
import { APP_CONFIG } from '../config/config.module';
import type { AppConfig } from '../config/config.schema';
import { PrismaService } from '../prisma/prisma.service';
import { REDIS } from '../redis/redis.module';
import { INSTANCE_QUEUE, InstancesService } from './instances.service';

export const INSTANCE_QUEUE_EVENTS = Symbol('INSTANCE_QUEUE_EVENTS');
export const INSTANCE_SUBSCRIBER = Symbol('INSTANCE_SUBSCRIBER');

const SWEEP_INTERVAL_MS = 15_000;

/** `start-<uuid>` / `stop-<uuid>[-suffix]` → kind + instance id. */
export function parseJobId(jobId: string): { kind: 'start' | 'stop'; instanceId: string } | null {
  const m = /^(start|stop)-([0-9a-f-]{36})(?:-[a-z]+)?$/.exec(jobId);
  return m ? { kind: m[1] as 'start' | 'stop', instanceId: m[2]! } : null;
}

/** Strips the orchestrator's error to a stable code (no stack traces or paths shown to players). */
export function publicError(reason: string | undefined): string {
  const code =
    /^(IMAGE_NOT_FOUND|NO_FREE_PORT|NOT_READY|INVALID_JOB|START_TIMEOUT|QUEUE_UNAVAILABLE|CAPACITY)\b/.exec(
      reason ?? '',
    );
  return code ? code[1]! : 'START_FAILED';
}

/**
 * Applies orchestrator outcomes to the DB (§13.2):
 *  - QueueEvents completed/failed → RUNNING / STOPPED / FAILED,
 *  - the `instances:expired` channel (reaper, orphan, gone) → STOPPED,
 *  - a periodic sweep for events missed while the API was down, and the 60 s start timeout.
 * Every transition is conditional on the current status, so replays and races are harmless.
 */
@Injectable()
export class InstanceSyncService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(InstanceSyncService.name);
  private sweepTimer: NodeJS.Timeout | null = null;
  private sweeping: Promise<void> | null = null;

  constructor(
    private readonly prisma: PrismaService,
    private readonly instances: InstancesService,
    @Inject(REDIS) private readonly redis: Redis,
    @Inject(INSTANCE_QUEUE) private readonly queue: Queue,
    @Inject(INSTANCE_QUEUE_EVENTS) private readonly queueEvents: QueueEvents,
    @Inject(INSTANCE_SUBSCRIBER) private readonly subscriber: Redis,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  async onModuleInit(): Promise<void> {
    this.queueEvents.on(
      'completed',
      ({ jobId, returnvalue }) => void this.safe(() => this.onCompleted(jobId, returnvalue)),
    );
    this.queueEvents.on(
      'failed',
      ({ jobId, failedReason }) => void this.safe(() => this.onFailed(jobId, failedReason)),
    );
    await this.subscriber.subscribe(INSTANCE_KEYS.expiredChannel);
    this.subscriber.on(
      'message',
      (_channel, message) => void this.safe(() => this.onExpiredMessage(message)),
    );
    this.sweepTimer = setInterval(() => void this.sweep(), SWEEP_INTERVAL_MS);
    this.sweepTimer.unref();
  }

  async onModuleDestroy(): Promise<void> {
    if (this.sweepTimer) clearInterval(this.sweepTimer);
    await this.sweeping;
  }

  private async safe(fn: () => Promise<void>): Promise<void> {
    try {
      await fn();
    } catch (err) {
      this.logger.error({ err: String(err) }, 'Instance sync failed');
    }
  }

  private async row(instanceId: string) {
    return this.prisma.instance.findUnique({
      where: { id: instanceId },
      include: {
        challenge: { select: { id: true, title: true, deploySpec: true, attackboxEnabled: true } },
      },
    });
  }

  async onCompleted(jobId: string, returnvalue: unknown): Promise<void> {
    const parsed = parseJobId(jobId);
    if (!parsed) return;
    const result = (
      typeof returnvalue === 'string' ? JSON.parse(returnvalue) : returnvalue
    ) as InstanceJobResult;
    if (parsed.kind === 'start' && result?.kind === 'start') return this.applyStarted(result);
    if (parsed.kind === 'stop') return this.applyStopped(parsed.instanceId);
  }

  private async applyStarted(r: Extract<InstanceJobResult, { kind: 'start' }>): Promise<void> {
    const moved = await this.prisma.$transaction(async (tx) => {
      const m = await tx.instance.updateMany({
        where: { id: r.instanceId, status: 'STARTING' },
        data: {
          status: 'RUNNING',
          endpoints: (r.endpoints ?? []) as unknown as Prisma.InputJsonValue,
          networks: r.networks ?? [],
        },
      });
      if (m.count && r.containers?.length) {
        await tx.instanceContainer.createMany({
          data: r.containers.map((c) => ({
            instanceId: r.instanceId,
            hostName: c.hostName,
            containerId: c.containerId,
          })),
          skipDuplicates: true,
        });
      }
      return m;
    });
    const row = await this.row(r.instanceId);
    if (!row) return;
    if (moved.count) {
      await this.redis.hset(
        INSTANCE_KEYS.state,
        row.id,
        encodeInstanceState('RUNNING', row.expiresAt),
      );
      this.instances.emit(row);
      return;
    }
    // Replayed event (sweep + QueueEvents both delivered it): already applied, nothing to do.
    if (row.status === 'RUNNING') return;
    // Stopped (or failed by timeout) while the container was being created: the first stop job may
    // have run before the container existed, so send another one.
    await this.instances.enqueueStop(r.instanceId, 'user', '-late');
  }

  private async applyStopped(instanceId: string, reason?: string): Promise<void> {
    const moved = await this.prisma.instance.updateMany({
      where: { id: instanceId, status: { in: ['STARTING', 'RUNNING', 'STOPPING'] } },
      data: { status: 'STOPPED', stoppedAt: new Date(), ...(reason ? { error: reason } : {}) },
    });
    await this.redis.hdel(INSTANCE_KEYS.state, instanceId);
    if (moved.count) {
      const row = await this.row(instanceId);
      if (row) this.instances.emit(row);
    }
  }

  async onFailed(jobId: string, failedReason: string | undefined): Promise<void> {
    const parsed = parseJobId(jobId);
    if (!parsed) return;
    if (parsed.kind === 'start') {
      this.logger.warn({ instanceId: parsed.instanceId, failedReason }, 'Instance start failed');
      await this.instances.markFailed(parsed.instanceId, publicError(failedReason));
      return;
    }
    // A stop that failed after its retries: drop the state entry so the orchestrator's
    // reconciliation removes the container as an orphan and reports it back.
    this.logger.error({ instanceId: parsed.instanceId, failedReason }, 'Instance stop failed');
    await this.redis.hdel(INSTANCE_KEYS.state, parsed.instanceId);
  }

  async onExpiredMessage(message: string): Promise<void> {
    let data: unknown;
    try {
      data = JSON.parse(message);
    } catch {
      return;
    }
    const event = InstanceExpiredEvent.safeParse(data);
    if (!event.success) return;
    await this.applyStopped(
      event.data.instanceId,
      event.data.reason === 'expired' ? undefined : event.data.reason.toUpperCase(),
    );
  }

  /** Catches up on missed queue events and enforces the start timeout. */
  async sweep(): Promise<void> {
    if (this.sweeping) return this.sweeping;
    this.sweeping = (async () => {
      try {
        const cutoff = new Date(Date.now() - this.config.INSTANCE_START_TIMEOUT_SEC * 1000);
        const stale = await this.prisma.instance.findMany({
          where: { status: { in: ['STARTING', 'STOPPING'] }, updatedAt: { lt: cutoff } },
          select: { id: true, status: true },
        });
        for (const s of stale) {
          const kind = s.status === 'STARTING' ? 'start' : 'stop';
          const job = await this.queue.getJob(instanceJobId(kind, s.id));
          const state = job ? await job.getState() : 'missing';
          if (state === 'completed') await this.onCompleted(job!.id!, job!.returnvalue);
          else if (state === 'failed') await this.onFailed(job!.id!, job!.failedReason);
          else if (kind === 'start') {
            // Never picked up (orchestrator down) or stuck: fail it and make sure nothing lingers.
            await job?.remove().catch(() => undefined);
            await this.instances.markFailed(s.id, 'START_TIMEOUT');
            await this.instances.enqueueStop(s.id, 'user', '-timeout');
          }
        }
      } catch (err) {
        this.logger.error({ err: String(err) }, 'Instance sweep failed');
      } finally {
        this.sweeping = null;
      }
    })();
    return this.sweeping;
  }
}
