import {
  Inject,
  Injectable,
  Logger,
  type OnModuleDestroy,
  type OnModuleInit,
} from '@nestjs/common';
import {
  ATTACKBOX_KEYS,
  AttackboxExpiredEvent,
  attackboxJobId,
  type AttackboxStartResult,
  AttackboxUpdatedEvent,
  encodeAttackboxState,
} from '@flaghub/shared';
import type { Prisma } from '@prisma/client';
import type { Queue, QueueEvents } from 'bullmq';
import type Redis from 'ioredis';
import { APP_CONFIG } from '../config/config.module';
import type { AppConfig } from '../config/config.schema';
import { RPC_QUEUE, RPC_QUEUE_EVENTS } from '../orchestrator/orchestrator-rpc.service';
import { PrismaService } from '../prisma/prisma.service';
import { REDIS } from '../redis/redis.module';
import { AttackboxService } from './attackbox.service';

export const ATTACKBOX_SUBSCRIBER = Symbol('ATTACKBOX_SUBSCRIBER');
const SWEEP_INTERVAL_MS = 15_000;

/** `abx-start-<uuid>` / `abx-stop-<uuid>[-suffix]` → kind + attackbox id. */
export function parseAttackboxJobId(
  jobId: string,
): { kind: 'start' | 'stop'; attackboxId: string } | null {
  const m = /^abx-(start|stop)-([0-9a-f-]{36})(?:-[a-z]+)?$/.exec(jobId);
  return m ? { kind: m[1] as 'start' | 'stop', attackboxId: m[2]! } : null;
}

/** Orchestrator errors → stable codes shown to players. */
export function attackboxError(reason: string | undefined): string {
  const code =
    /^(IMAGE_NOT_FOUND|NOT_READY|INVALID_JOB|START_TIMEOUT|QUEUE_UNAVAILABLE|CAPACITY)\b/.exec(
      reason ?? '',
    );
  return code ? code[1]! : 'START_FAILED';
}

/**
 * Applies orchestrator outcomes for attackboxes (§13.7): job results, the `attackboxes:expired`
 * channel (expiry, idle, orphan, gone), `attackbox:updated` (attached to / detached from instance
 * networks) and a sweep for missed events and the start timeout. Transitions are conditional.
 */
@Injectable()
export class AttackboxSyncService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(AttackboxSyncService.name);
  private sweepTimer: NodeJS.Timeout | null = null;
  private sweeping: Promise<void> | null = null;

  constructor(
    private readonly prisma: PrismaService,
    private readonly boxes: AttackboxService,
    @Inject(REDIS) private readonly redis: Redis,
    @Inject(RPC_QUEUE) private readonly queue: Queue,
    @Inject(RPC_QUEUE_EVENTS) private readonly queueEvents: QueueEvents,
    @Inject(ATTACKBOX_SUBSCRIBER) private readonly subscriber: Redis,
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
    await this.subscriber.subscribe(ATTACKBOX_KEYS.expiredChannel, ATTACKBOX_KEYS.updatedChannel);
    this.subscriber.on(
      'message',
      (channel: string, message: string) => void this.safe(() => this.onMessage(channel, message)),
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
      this.logger.error({ err: String(err) }, 'Attackbox sync failed');
    }
  }

  async onCompleted(jobId: string, returnvalue: unknown): Promise<void> {
    const parsed = parseAttackboxJobId(jobId);
    if (!parsed) return;
    const result = (typeof returnvalue === 'string' ? JSON.parse(returnvalue) : returnvalue) as
      AttackboxStartResult | { kind: string };
    if (parsed.kind === 'start' && result?.kind === 'attackbox:start')
      return this.applyStarted(result as AttackboxStartResult);
    if (parsed.kind === 'stop') return this.applyStopped(parsed.attackboxId);
  }

  private async applyStarted(r: AttackboxStartResult): Promise<void> {
    const moved = await this.prisma.attackbox.updateMany({
      where: { id: r.attackboxId, status: 'STARTING' },
      data: {
        status: 'RUNNING',
        containerId: r.containerId,
        ips: (r.ips ?? []) as unknown as Prisma.InputJsonValue,
        lastActiveAt: new Date(),
      },
    });
    const row = await this.prisma.attackbox.findUnique({ where: { id: r.attackboxId } });
    if (!row) return;
    if (moved.count) {
      await this.redis.hset(
        ATTACKBOX_KEYS.state,
        row.id,
        encodeAttackboxState('RUNNING', row.expiresAt, row.teamId),
      );
      await this.boxes.emit(row);
      return;
    }
    if (row.status === 'RUNNING') return; // replay
    // Stopped or failed while starting: make sure the container does not survive.
    await this.boxes.enqueueStop(row.id, row.teamId, 'user', '-late');
  }

  private async applyStopped(attackboxId: string, reason?: string): Promise<void> {
    const moved = await this.prisma.attackbox.updateMany({
      where: { id: attackboxId, status: { in: ['STARTING', 'RUNNING', 'STOPPING'] } },
      data: { status: 'STOPPED', stoppedAt: new Date(), ...(reason ? { error: reason } : {}) },
    });
    await this.redis.hdel(ATTACKBOX_KEYS.state, attackboxId);
    if (moved.count) {
      const row = await this.prisma.attackbox.findUnique({ where: { id: attackboxId } });
      if (row) await this.boxes.emit(row);
    }
  }

  async onFailed(jobId: string, failedReason: string | undefined): Promise<void> {
    const parsed = parseAttackboxJobId(jobId);
    if (!parsed) return;
    if (parsed.kind === 'start') {
      this.logger.warn({ attackboxId: parsed.attackboxId, failedReason }, 'Attackbox start failed');
      const row = await this.prisma.attackbox.findUnique({ where: { id: parsed.attackboxId } });
      await this.boxes.markFailed(parsed.attackboxId, attackboxError(failedReason));
      if (row) await this.boxes.enqueueStop(row.id, row.teamId, 'user', '-cleanup');
      return;
    }
    this.logger.error({ attackboxId: parsed.attackboxId, failedReason }, 'Attackbox stop failed');
    await this.redis.hdel(ATTACKBOX_KEYS.state, parsed.attackboxId);
  }

  async onMessage(channel: string, message: string): Promise<void> {
    let data: unknown;
    try {
      data = JSON.parse(message);
    } catch {
      return;
    }
    if (channel === ATTACKBOX_KEYS.expiredChannel) {
      const e = AttackboxExpiredEvent.safeParse(data);
      if (e.success)
        await this.applyStopped(
          e.data.attackboxId,
          e.data.reason === 'expired' ? undefined : e.data.reason.toUpperCase(),
        );
      return;
    }
    if (channel === ATTACKBOX_KEYS.updatedChannel) {
      const e = AttackboxUpdatedEvent.safeParse(data);
      if (!e.success) return;
      const moved = await this.prisma.attackbox.updateMany({
        where: { id: e.data.attackboxId, status: 'RUNNING' },
        data: { ips: e.data.ips as unknown as Prisma.InputJsonValue },
      });
      if (moved.count) {
        const row = await this.prisma.attackbox.findUnique({ where: { id: e.data.attackboxId } });
        if (row) await this.boxes.emit(row);
      }
    }
  }

  /** Missed queue events and the start timeout. */
  async sweep(): Promise<void> {
    if (this.sweeping) return this.sweeping;
    this.sweeping = (async () => {
      try {
        const cutoff = new Date(Date.now() - this.config.ATTACKBOX_START_TIMEOUT_SEC * 1000);
        const stale = await this.prisma.attackbox.findMany({
          where: { status: { in: ['STARTING', 'STOPPING'] }, updatedAt: { lt: cutoff } },
          select: { id: true, status: true, teamId: true },
        });
        for (const s of stale) {
          const kind = s.status === 'STARTING' ? 'start' : 'stop';
          const job = await this.queue.getJob(attackboxJobId(kind, s.id));
          const state = job ? await job.getState() : 'missing';
          if (state === 'completed') await this.onCompleted(job!.id!, job!.returnvalue);
          else if (state === 'failed') await this.onFailed(job!.id!, job!.failedReason);
          else if (kind === 'start') {
            await job?.remove().catch(() => undefined);
            await this.boxes.markFailed(s.id, 'START_TIMEOUT');
            await this.boxes.enqueueStop(s.id, s.teamId, 'user', '-timeout');
          }
        }
      } catch (err) {
        this.logger.error({ err: String(err) }, 'Attackbox sweep failed');
      } finally {
        this.sweeping = null;
      }
    })();
    return this.sweeping;
  }
}
