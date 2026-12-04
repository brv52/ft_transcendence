import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { AnnouncementCreateDto as AnnouncementCreateSchema } from '@flaghub/shared';
import { createZodDto } from 'nestjs-zod';
import type { AuthUser } from '../auth/auth.types';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { Public } from '../auth/decorators/public.decorator';
import { Roles } from '../auth/decorators/roles.decorator';
import { AnnouncementsService } from './announcements.service';

class AnnouncementCreateDto extends createZodDto(AnnouncementCreateSchema) {}

@ApiTags('announcements')
@Controller()
export class AnnouncementsController {
  constructor(private readonly announcements: AnnouncementsService) {}

  @Public()
  @Get('announcements')
  list() {
    return this.announcements.list();
  }

  @ApiBearerAuth()
  @Roles('ADMIN')
  @Post('admin/announcements')
  create(@Body() dto: AnnouncementCreateDto, @CurrentUser() actor: AuthUser) {
    return this.announcements.create(dto, actor);
  }

  @ApiBearerAuth()
  @Roles('ADMIN')
  @Delete('admin/announcements/:id')
  @HttpCode(HttpStatus.NO_CONTENT)
  remove(@Param('id', new ParseUUIDPipe()) id: string, @CurrentUser() actor: AuthUser) {
    return this.announcements.remove(id, actor);
  }
}
