import { Module } from '@nestjs/common';
import { AdminModule } from './admin/admin.module';
import { AuditModule } from './audit/audit.module';
import { AuthModule } from './auth/auth.module';
import { CoreModule } from './core.module';
import { NotificationsModule } from './notifications/notifications.module';
import { PrismaModule } from './prisma/prisma.module';
import { GlobalRateLimitModule, RateLimitModule } from './rate-limit/rate-limit.module';
import { RedisModule } from './redis/redis.module';
import { SecretsModule } from './secrets/secrets.module';
import { TeamsModule } from './teams/teams.module';
import { UsersModule } from './users/users.module';

@Module({
  imports: [
    CoreModule,
    SecretsModule,
    PrismaModule,
    RedisModule,
    AuditModule,
    NotificationsModule,
    // Guard order: global rate limit → authentication + roles → route rate limits.
    GlobalRateLimitModule,
    AuthModule,
    RateLimitModule,
    TeamsModule,
    UsersModule,
    AdminModule,
  ],
})
export class AppModule {}
