import { Global, Inject, Module, type OnModuleDestroy } from '@nestjs/common';
import { CHECKS_QUEUE, INSTANCES_QUEUE } from '@flaghub/shared';
import { Queue, QueueEvents } from 'bullmq';
import { APP_CONFIG } from '../config/config.module';
import type { AppConfig } from '../config/config.schema';
import { APP_SECRETS, type AppSecrets } from '../secrets/secrets.types';
import {
  CHECK_QUEUE,
  CHECK_QUEUE_EVENTS,
  OrchestratorRpcService,
  RPC_QUEUE,
  RPC_QUEUE_EVENTS,
} from './orchestrator-rpc.service';

export const bullConnection = (c: AppConfig, s: AppSecrets) => ({
  host: c.REDIS_HOST,
  port: c.REDIS_PORT,
  password: s.redisPassword || undefined,
  maxRetriesPerRequest: null,
});

const events = (name: string) => ({
  inject: [APP_CONFIG, APP_SECRETS],
  useFactory: async (c: AppConfig, s: AppSecrets) => {
    const e = new QueueEvents(name, { connection: bullConnection(c, s) });
    await e.waitUntilReady();
    return e;
  },
});

/**
 * Request/response jobs to the orchestrator (§13.3): the API never talks to Docker, it asks the
 * orchestrator through BullMQ and waits a bounded time for the answer.
 */
@Global()
@Module({
  providers: [
    OrchestratorRpcService,
    {
      provide: RPC_QUEUE,
      inject: [APP_CONFIG, APP_SECRETS],
      useFactory: (c: AppConfig, s: AppSecrets) =>
        new Queue(INSTANCES_QUEUE, { connection: bullConnection(c, s) }),
    },
    { provide: RPC_QUEUE_EVENTS, ...events(INSTANCES_QUEUE) },
    {
      provide: CHECK_QUEUE,
      inject: [APP_CONFIG, APP_SECRETS],
      useFactory: (c: AppConfig, s: AppSecrets) =>
        new Queue(CHECKS_QUEUE, { connection: bullConnection(c, s) }),
    },
    { provide: CHECK_QUEUE_EVENTS, ...events(CHECKS_QUEUE) },
  ],
  exports: [OrchestratorRpcService, RPC_QUEUE, RPC_QUEUE_EVENTS, CHECK_QUEUE, CHECK_QUEUE_EVENTS],
})
export class OrchestratorModule implements OnModuleDestroy {
  constructor(
    @Inject(RPC_QUEUE) private readonly rpc: Queue,
    @Inject(RPC_QUEUE_EVENTS) private readonly rpcEvents: QueueEvents,
    @Inject(CHECK_QUEUE) private readonly checks: Queue,
    @Inject(CHECK_QUEUE_EVENTS) private readonly checkEvents: QueueEvents,
  ) {}

  async onModuleDestroy(): Promise<void> {
    await Promise.allSettled([
      this.rpcEvents.close(),
      this.checkEvents.close(),
      this.rpc.close(),
      this.checks.close(),
    ]);
  }
}
