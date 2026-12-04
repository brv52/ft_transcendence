import { Inject, Module, type OnModuleDestroy } from '@nestjs/common';
import { INSTANCES_QUEUE } from '@flaghub/shared';
import { Queue, QueueEvents } from 'bullmq';
import type Redis from 'ioredis';
import { ChallengesModule } from '../challenges/challenges.module';
import { APP_CONFIG } from '../config/config.module';
import type { AppConfig } from '../config/config.schema';
import { createRedis } from '../redis/redis.module';
import { APP_SECRETS, type AppSecrets } from '../secrets/secrets.types';
import { TeamsModule } from '../teams/teams.module';
import { InstanceEventsService } from './instance-events.service';
import {
  INSTANCE_QUEUE_EVENTS,
  INSTANCE_SUBSCRIBER,
  InstanceSyncService,
} from './instance-sync.service';
import { AdminInstancesController, InstancesController } from './instances.controller';
import { INSTANCE_QUEUE, InstancesService } from './instances.service';

/** BullMQ needs its own connections (blocking reads; maxRetriesPerRequest must be null). */
const bullConnection = (c: AppConfig, s: AppSecrets) => ({
  host: c.REDIS_HOST,
  port: c.REDIS_PORT,
  password: s.redisPassword || undefined,
  maxRetriesPerRequest: null,
});

@Module({
  imports: [TeamsModule, ChallengesModule],
  controllers: [InstancesController, AdminInstancesController],
  providers: [
    InstancesService,
    InstanceSyncService,
    InstanceEventsService,
    {
      provide: INSTANCE_QUEUE,
      inject: [APP_CONFIG, APP_SECRETS],
      useFactory: (c: AppConfig, s: AppSecrets) =>
        new Queue(INSTANCES_QUEUE, { connection: bullConnection(c, s) }),
    },
    {
      provide: INSTANCE_QUEUE_EVENTS,
      inject: [APP_CONFIG, APP_SECRETS],
      useFactory: async (c: AppConfig, s: AppSecrets) => {
        const events = new QueueEvents(INSTANCES_QUEUE, { connection: bullConnection(c, s) });
        await events.waitUntilReady();
        return events;
      },
    },
    {
      // Pub/sub needs a dedicated connection (a subscribed client can't run other commands).
      provide: INSTANCE_SUBSCRIBER,
      inject: [APP_CONFIG, APP_SECRETS],
      useFactory: createRedis,
    },
  ],
  exports: [InstancesService, InstanceEventsService],
})
export class InstancesModule implements OnModuleDestroy {
  constructor(
    @Inject(INSTANCE_QUEUE) private readonly queue: Queue,
    @Inject(INSTANCE_QUEUE_EVENTS) private readonly queueEvents: QueueEvents,
    @Inject(INSTANCE_SUBSCRIBER) private readonly subscriber: Redis,
  ) {}

  async onModuleDestroy(): Promise<void> {
    await Promise.allSettled([this.queueEvents.close(), this.queue.close()]);
    this.subscriber.disconnect();
  }
}
