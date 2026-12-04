import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import {
  AdminUserCreateDto as AdminUserCreateSchema,
  AdminUserListQuery as AdminUserListQuerySchema,
  AdminUserUpdateDto as AdminUserUpdateSchema,
  AuditLogQuery as AuditLogQuerySchema,
  FlagShareAlertQuery as FlagShareAlertQuerySchema,
} from '@flaghub/shared';
import { createZodDto } from 'nestjs-zod';
import type { AuthUser } from '../auth/auth.types';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { Roles } from '../auth/decorators/roles.decorator';
import { AdminStatsService } from './admin-stats.service';
import { AdminUsersService } from './admin-users.service';
import { AuditLogsService } from './audit-logs.service';
import { FlagShareAlertsService } from './flag-share-alerts.service';

class AdminUserListQuery extends createZodDto(AdminUserListQuerySchema) {}
class AdminUserCreateDto extends createZodDto(AdminUserCreateSchema) {}
class AdminUserUpdateDto extends createZodDto(AdminUserUpdateSchema) {}
class AuditLogQuery extends createZodDto(AuditLogQuerySchema) {}
class FlagShareAlertQuery extends createZodDto(FlagShareAlertQuerySchema) {}

const uuid = new ParseUUIDPipe();

@ApiTags('admin')
@ApiBearerAuth()
@Roles('ADMIN')
@Controller('admin')
export class AdminController {
  constructor(
    private readonly users: AdminUsersService,
    private readonly auditLogs: AuditLogsService,
    private readonly flagShareAlerts: FlagShareAlertsService,
    private readonly statsService: AdminStatsService,
  ) {}

  @Get('stats')
  stats() {
    return this.statsService.stats();
  }

  @Get('users')
  listUsers(@Query() q: AdminUserListQuery) {
    return this.users.list(q);
  }

  @Post('users')
  createUser(@Body() dto: AdminUserCreateDto, @CurrentUser() actor: AuthUser) {
    return this.users.create(dto, actor);
  }

  @Patch('users/:id')
  updateUser(
    @Param('id', uuid) id: string,
    @Body() dto: AdminUserUpdateDto,
    @CurrentUser() actor: AuthUser,
  ) {
    return this.users.update(id, dto, actor);
  }

  @Delete('users/:id')
  @HttpCode(HttpStatus.NO_CONTENT)
  deleteUser(@Param('id', uuid) id: string, @CurrentUser() actor: AuthUser) {
    return this.users.remove(id, actor);
  }

  @Post('users/:id/2fa/reset')
  @HttpCode(HttpStatus.NO_CONTENT)
  resetTwoFactor(@Param('id', uuid) id: string, @CurrentUser() actor: AuthUser) {
    return this.users.resetTwoFactor(id, actor);
  }

  @Get('audit-logs')
  listAuditLogs(@Query() q: AuditLogQuery) {
    return this.auditLogs.list(q);
  }

  @Get('flag-share-alerts')
  listFlagShareAlerts(@Query() q: FlagShareAlertQuery) {
    return this.flagShareAlerts.list(q);
  }

  @Post('flag-share-alerts/:id/resolve')
  @HttpCode(HttpStatus.OK)
  resolveFlagShareAlert(@Param('id', uuid) id: string, @CurrentUser() actor: AuthUser) {
    return this.flagShareAlerts.resolve(id, actor);
  }
}
