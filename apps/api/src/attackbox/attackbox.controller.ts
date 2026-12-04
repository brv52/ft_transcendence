import type { Request, Response } from 'express';
import {
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  Req,
  Res,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { AdminAttackboxListQuery as AdminAttackboxListQuerySchema } from '@flaghub/shared';
import { createZodDto } from 'nestjs-zod';
import type { AuthUser } from '../auth/auth.types';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { Roles } from '../auth/decorators/roles.decorator';
import { LIMITS, RateLimit } from '../rate-limit/rate-limit.decorator';
import { AttackboxService } from './attackbox.service';

class AdminAttackboxListQuery extends createZodDto(AdminAttackboxListQuerySchema) {}

@ApiTags('attackbox')
@ApiBearerAuth()
@Controller('attackbox')
export class AttackboxController {
  constructor(private readonly boxes: AttackboxService) {}

  @Get()
  async get(@CurrentUser() user: AuthUser, @Res({ passthrough: true }) res: Response) {
    const view = await this.boxes.get(user);
    if (!view) res.status(HttpStatus.NO_CONTENT);
    return view ?? undefined;
  }

  @RateLimit(LIMITS.attackboxStart)
  @Post()
  @HttpCode(HttpStatus.ACCEPTED)
  start(@CurrentUser() user: AuthUser) {
    return this.boxes.start(user);
  }

  @Post('extend')
  @HttpCode(HttpStatus.OK)
  extend(@CurrentUser() user: AuthUser) {
    return this.boxes.extend(user);
  }

  @Delete()
  @HttpCode(HttpStatus.ACCEPTED)
  stop(@CurrentUser() user: AuthUser) {
    return this.boxes.stop(user);
  }

  @RateLimit(LIMITS.terminalTicket)
  @Post('ticket')
  @HttpCode(HttpStatus.OK)
  ticket(@CurrentUser() user: AuthUser, @Req() req: Request) {
    return this.boxes.ticket(user, req.ip);
  }
}

@ApiTags('admin')
@ApiBearerAuth()
@Roles('ADMIN')
@Controller('admin/attackboxes')
export class AdminAttackboxController {
  constructor(private readonly boxes: AttackboxService) {}

  @Get()
  list(@Query() q: AdminAttackboxListQuery) {
    return this.boxes.adminList(q);
  }

  @Delete(':id')
  @HttpCode(HttpStatus.ACCEPTED)
  kill(@Param('id', new ParseUUIDPipe()) id: string, @CurrentUser() user: AuthUser) {
    return this.boxes.adminKill(id, user);
  }
}
