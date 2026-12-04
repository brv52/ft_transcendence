import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Patch,
  Query,
  Req,
  Res,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import {
  DeleteAccountDto as DeleteAccountSchema,
  ProfileUpdateDto as ProfileUpdateSchema,
  UserListQuery as UserListQuerySchema,
} from '@flaghub/shared';
import type { Request, Response } from 'express';
import { createZodDto } from 'nestjs-zod';
import { clearRefreshCookie } from '../auth/auth.controller';
import { type AuthUser, requestMeta } from '../auth/auth.types';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { Public } from '../auth/decorators/public.decorator';
import { LIMITS, RateLimit } from '../rate-limit/rate-limit.decorator';
import { InvitesService } from '../teams/invites.service';
import { UsersService } from './users.service';

class UserListQuery extends createZodDto(UserListQuerySchema) {}
class ProfileUpdateDto extends createZodDto(ProfileUpdateSchema) {}
class DeleteAccountDto extends createZodDto(DeleteAccountSchema) {}

@ApiTags('users')
@Controller('users')
export class UsersController {
  constructor(
    private readonly users: UsersService,
    private readonly invites: InvitesService,
  ) {}

  @Public()
  @Get()
  list(@Query() q: UserListQuery) {
    return this.users.list(q);
  }

  // `me/*` routes are declared before `:username` so they are not shadowed.
  @ApiBearerAuth()
  @Get('me/invites')
  myInvites(@CurrentUser() user: AuthUser) {
    return this.invites.listMine(user.id);
  }

  @ApiBearerAuth()
  @Patch('me')
  updateMe(@CurrentUser() user: AuthUser, @Body() dto: ProfileUpdateDto) {
    return this.users.updateMe(user.id, dto);
  }

  @ApiBearerAuth()
  @RateLimit(LIMITS.auth)
  @Delete('me')
  @HttpCode(HttpStatus.NO_CONTENT)
  async deleteMe(
    @CurrentUser() user: AuthUser,
    @Body() dto: DeleteAccountDto,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    await this.users.deleteMe(user.id, dto.password, requestMeta(req));
    clearRefreshCookie(res);
  }

  @Public()
  @Get(':username')
  profile(@Param('username') username: string) {
    return this.users.profile(username);
  }
}
