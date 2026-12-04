import { Module } from '@nestjs/common';
import { AuditModule } from './audit/audit.module';
import { AuthModule } from './auth/auth.module';
import { CoreModule } from './core.module';
import { PrismaModule } from './prisma/prisma.module';
import { GlobalRateLimitModule, RateLimitModule } from './rate-limit/rate-limit.module';
import { RedisModule } from './redis/redis.module';
import { SecretsModule } from './secrets/secrets.module';

@Module({
  imports: [
    CoreModule,
    SecretsModule,
    PrismaModule,
    RedisModule,
    AuditModule,
    GlobalRateLimitModule,
    AuthModule,
    RateLimitModule,
  ],
})
export class AppModule {}
