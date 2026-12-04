import { Inject, Module, type OnModuleDestroy } from '@nestjs/common';
import type Redis from 'ioredis';
import { APP_CONFIG } from '../config/config.module';
import { createRedis } from '../redis/redis.module';
import { APP_SECRETS } from '../secrets/secrets.types';
import { TeamsModule } from '../teams/teams.module';
import { ATTACKBOX_SUBSCRIBER, AttackboxSyncService } from './attackbox-sync.service';
import { AdminAttackboxController, AttackboxController } from './attackbox.controller';
import { AttackboxService } from './attackbox.service';

@Module({
  imports: [TeamsModule],
  controllers: [AttackboxController, AdminAttackboxController],
  providers: [
    AttackboxService,
    AttackboxSyncService,
    {
      // Pub/sub needs a dedicated connection.
      provide: ATTACKBOX_SUBSCRIBER,
      inject: [APP_CONFIG, APP_SECRETS],
      useFactory: createRedis,
    },
  ],
  exports: [AttackboxService],
})
export class AttackboxModule implements OnModuleDestroy {
  constructor(@Inject(ATTACKBOX_SUBSCRIBER) private readonly subscriber: Redis) {}

  onModuleDestroy(): void {
    this.subscriber.disconnect();
  }
}
