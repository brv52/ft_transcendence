import { Inject, Module, type OnApplicationShutdown } from '@nestjs/common';
import type Redis from 'ioredis';
import { APP_CONFIG } from '../config/config.module';
import { InstancesModule } from '../instances/instances.module';
import { createRedis } from '../redis/redis.module';
import { APP_SECRETS } from '../secrets/secrets.types';
import { TeamsModule } from '../teams/teams.module';
import { PresenceService } from './presence.service';
import { RealtimeGateway, WS_PUB, WS_SUB } from './realtime.gateway';

/** The Socket.IO gateway plus the Redis adapter's own pub/sub connections. */
@Module({
  imports: [TeamsModule, InstancesModule],
  providers: [
    RealtimeGateway,
    PresenceService,
    { provide: WS_PUB, inject: [APP_CONFIG, APP_SECRETS], useFactory: createRedis },
    { provide: WS_SUB, inject: [WS_PUB], useFactory: (pub: Redis) => pub.duplicate() },
  ],
})
export class RealtimeModule implements OnApplicationShutdown {
  constructor(
    @Inject(WS_PUB) private readonly pub: Redis,
    @Inject(WS_SUB) private readonly sub: Redis,
  ) {}

  /** After Nest closed the Socket.IO server (onModuleDestroy runs before, while it still unsubscribes). */
  async onApplicationShutdown(): Promise<void> {
    await Promise.allSettled([this.sub.quit(), this.pub.quit()]);
  }
}
