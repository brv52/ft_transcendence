import { Module } from '@nestjs/common';
import { TeamsModule } from '../teams/teams.module';
import { AdminController } from './admin.controller';
import { AdminUsersService } from './admin-users.service';
import { AuditLogsService } from './audit-logs.service';
import { FlagShareAlertsService } from './flag-share-alerts.service';

@Module({
  imports: [TeamsModule],
  controllers: [AdminController],
  providers: [AdminUsersService, AuditLogsService, FlagShareAlertsService],
})
export class AdminModule {}
