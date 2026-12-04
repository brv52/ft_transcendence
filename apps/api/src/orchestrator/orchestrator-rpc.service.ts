import { randomUUID } from 'node:crypto';
import { HttpStatus, Inject, Injectable, Logger } from '@nestjs/common';
import type { ImagesResult, InspectResult } from '@flaghub/shared';
import type { Queue, QueueEvents } from 'bullmq';
import { AppException } from '../common/errors/app.exception';

export const RPC_QUEUE = Symbol('RPC_QUEUE');
export const RPC_QUEUE_EVENTS = Symbol('RPC_QUEUE_EVENTS');
export const CHECK_QUEUE = Symbol('CHECK_QUEUE');
export const CHECK_QUEUE_EVENTS = Symbol('CHECK_QUEUE_EVENTS');

export const RPC_TIMEOUT_MS = 5000;

const unavailable = () =>
  new AppException(
    HttpStatus.SERVICE_UNAVAILABLE,
    'ORCHESTRATOR_UNAVAILABLE',
    'The instance service did not answer, try again shortly',
  );

@Injectable()
export class OrchestratorRpcService {
  private readonly logger = new Logger(OrchestratorRpcService.name);

  constructor(
    @Inject(RPC_QUEUE) private readonly queue: Queue,
    @Inject(RPC_QUEUE_EVENTS) private readonly events: QueueEvents,
  ) {}

  private async call<T>(name: string, data: object, timeoutMs = RPC_TIMEOUT_MS): Promise<T> {
    let job;
    try {
      job = await this.queue.add(name, data, {
        jobId: `rpc-${randomUUID()}`,
        attempts: 1,
        removeOnComplete: { age: 60 },
        removeOnFail: { age: 600 },
      });
    } catch (err) {
      this.logger.warn({ err: String(err) }, 'Orchestrator RPC enqueue failed');
      throw unavailable();
    }
    try {
      return (await job.waitUntilFinished(this.events, timeoutMs)) as T;
    } catch (err) {
      this.logger.warn({ name, err: String(err) }, 'Orchestrator RPC failed');
      // Not picked up in time: don't let a late orchestrator run it for nobody.
      await job.remove().catch(() => undefined);
      throw unavailable();
    }
  }

  /** image → exists on the Docker host. */
  async inspect(images: string[]): Promise<Record<string, boolean>> {
    const r = await this.call<InspectResult>('inspect', { kind: 'inspect', images });
    return r?.images ?? {};
  }

  /** Every `flaghub/chal-*` image on the Docker host. */
  async images(): Promise<string[]> {
    const r = await this.call<ImagesResult>('images', { kind: 'images' });
    return Array.isArray(r?.images) ? r.images : [];
  }
}
