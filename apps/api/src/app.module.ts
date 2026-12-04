import { Module } from '@nestjs/common';
import { AdminModule } from './admin/admin.module';
import { AttackboxModule } from './attackbox/attackbox.module';
import { AuditModule } from './audit/audit.module';
import { AuthModule } from './auth/auth.module';
import { CategoriesModule } from './categories/categories.module';
import { ChallengesModule } from './challenges/challenges.module';
import { CoreModule } from './core.module';
import { CtfModule } from './ctf/ctf.module';
import { FilesModule } from './files/files.module';
import { InstancesModule } from './instances/instances.module';
import { RealtimeCoreModule } from './realtime/realtime-core.module';
import { RealtimeModule } from './realtime/realtime.module';
import { AchievementsModule } from './achievements/achievements.module';
import { AnnouncementsModule } from './announcements/announcements.module';
import { MetaModule } from './meta/meta.module';
import { NotificationsModule } from './notifications/notifications.module';
import { OrchestratorModule } from './orchestrator/orchestrator.module';
import { PrismaModule } from './prisma/prisma.module';
import { GlobalRateLimitModule, RateLimitModule } from './rate-limit/rate-limit.module';
import { RedisModule } from './redis/redis.module';
import { ScoringModule } from './scoring/scoring.module';
import { SecretsModule } from './secrets/secrets.module';
import { TeamsModule } from './teams/teams.module';
import { UsersModule } from './users/users.module';

@Module({
  imports: [
    CoreModule,
    SecretsModule,
    PrismaModule,
    RedisModule,
    OrchestratorModule,
    MetaModule,
    AuditModule,
    NotificationsModule,
    AchievementsModule,
    AnnouncementsModule,
    // Guard order: global rate limit → authentication + roles → route rate limits.
    GlobalRateLimitModule,
    AuthModule,
    RateLimitModule,
    TeamsModule,
    UsersModule,
    AdminModule,
    CtfModule,
    ScoringModule,
    CategoriesModule,
    ChallengesModule,
    FilesModule,
    InstancesModule,
    AttackboxModule,
    RealtimeCoreModule,
    RealtimeModule,
  ],
})
export class AppModule {}
