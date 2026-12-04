import type { Response } from 'express';
import {
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
  Res,
  Query,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { AdminInstanceListQuery as AdminInstanceListQuerySchema } from '@flaghub/shared';
import { createZodDto } from 'nestjs-zod';
import type { AuthUser } from '../auth/auth.types';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { Roles } from '../auth/decorators/roles.decorator';
import { LIMITS, RateLimit } from '../rate-limit/rate-limit.decorator';
import { InstancesService } from './instances.service';

class AdminInstanceListQuery extends createZodDto(AdminInstanceListQuerySchema) {}

const uuid = new ParseUUIDPipe();

@ApiTags('instances')
@ApiBearerAuth()
@Controller()
export class InstancesController {
  constructor(private readonly instances: InstancesService) {}

  @Get('instances')
  list(@CurrentUser() user: AuthUser) {
    return this.instances.listTeam(user);
  }

  @RateLimit(LIMITS.instanceStart)
  @Post('challenges/:id/instance')
  @HttpCode(HttpStatus.ACCEPTED)
  start(@Param('id', uuid) id: string, @CurrentUser() user: AuthUser) {
    return this.instances.start(id, user);
  }

  @Get('challenges/:id/instance')
  async get(
    @Param('id', uuid) id: string,
    @CurrentUser() user: AuthUser,
    @Res({ passthrough: true }) res: Response,
  ) {
    const view = await this.instances.getForChallenge(id, user);
    // No instance is not an error (a 404 would be logged by the browser on every challenge view).
    if (!view) res.status(HttpStatus.NO_CONTENT);
    return view ?? undefined;
  }

  @Post('challenges/:id/instance/extend')
  @HttpCode(HttpStatus.OK)
  extend(@Param('id', uuid) id: string, @CurrentUser() user: AuthUser) {
    return this.instances.extend(id, user);
  }

  @RateLimit(LIMITS.instanceStart)
  @Post('challenges/:id/instance/restart')
  @HttpCode(HttpStatus.ACCEPTED)
  restart(@Param('id', uuid) id: string, @CurrentUser() user: AuthUser) {
    return this.instances.restart(id, user);
  }

  @Delete('challenges/:id/instance')
  @HttpCode(HttpStatus.ACCEPTED)
  stop(@Param('id', uuid) id: string, @CurrentUser() user: AuthUser) {
    return this.instances.stop(id, user);
  }
}

@ApiTags('admin')
@ApiBearerAuth()
@Roles('ADMIN')
@Controller('admin/instances')
export class AdminInstancesController {
  constructor(private readonly instances: InstancesService) {}

  @Get()
  list(@Query() q: AdminInstanceListQuery) {
    return this.instances.adminList(q);
  }

  @Delete(':id')
  @HttpCode(HttpStatus.ACCEPTED)
  kill(@Param('id', uuid) id: string, @CurrentUser() user: AuthUser) {
    return this.instances.adminKill(id, user);
  }
}
