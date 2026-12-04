import { Global, Module } from '@nestjs/common';
import { RealtimeService } from './realtime.service';

/** Global so any domain module can emit without importing the gateway (and its dependencies). */
@Global()
@Module({ providers: [RealtimeService], exports: [RealtimeService] })
export class RealtimeCoreModule {}
