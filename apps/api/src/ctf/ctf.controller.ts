import { Body, Controller, Get, Patch } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { CtfConfigUpdateDto as CtfConfigUpdateSchema } from '@flaghub/shared';
import { createZodDto } from 'nestjs-zod';
import type { AuthUser } from '../auth/auth.types';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { Public } from '../auth/decorators/public.decorator';
import { Roles } from '../auth/decorators/roles.decorator';
import { CtfConfigService } from './ctf-config.service';

class CtfConfigUpdateDto extends createZodDto(CtfConfigUpdateSchema) {}

@ApiTags('ctf')
@Controller()
export class CtfController {
  constructor(private readonly ctf: CtfConfigService) {}

  /** Public phase/timing information for countdowns. */
  @Public()
  @Get('ctf')
  status() {
    return this.ctf.status();
  }

  @ApiBearerAuth()
  @Roles('ADMIN')
  @Get('admin/config')
  get() {
    return this.ctf.status();
  }

  @ApiBearerAuth()
  @Roles('ADMIN')
  @Patch('admin/config')
  update(@Body() dto: CtfConfigUpdateDto, @CurrentUser() actor: AuthUser) {
    return this.ctf.update(dto, actor);
  }
}
