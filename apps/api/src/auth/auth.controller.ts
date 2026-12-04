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
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import {
  AUTH,
  LoginDto as LoginSchema,
  PasswordChangeDto as PasswordChangeSchema,
  RegisterDto as RegisterSchema,
} from '@flaghub/shared';
import type { Request, Response } from 'express';
import { createZodDto } from 'nestjs-zod';
import { AuthService } from './auth.service';
import { type AuthUser, requestMeta } from './auth.types';
import { CurrentUser } from './decorators/current-user.decorator';
import { Public } from './decorators/public.decorator';
import { CsrfHeaderGuard } from './guards/csrf-header.guard';
import type { IssuedRefresh } from './refresh-token.service';

class RegisterDto extends createZodDto(RegisterSchema) {}
class LoginDto extends createZodDto(LoginSchema) {}
class PasswordChangeDto extends createZodDto(PasswordChangeSchema) {}

const cookieOptions = (expires?: Date) => ({
  httpOnly: true,
  secure: true,
  sameSite: 'strict' as const,
  path: AUTH.refreshCookiePath,
  ...(expires ? { expires } : {}),
});

export function setRefreshCookie(res: Response, refresh: IssuedRefresh): void {
  res.cookie(AUTH.refreshCookieName, refresh.token, cookieOptions(refresh.expiresAt));
}

export function clearRefreshCookie(res: Response): void {
  res.clearCookie(AUTH.refreshCookieName, cookieOptions());
}

const refreshCookie = (req: Request): string | undefined => {
  const v: unknown = req.cookies?.[AUTH.refreshCookieName];
  return typeof v === 'string' ? v : undefined;
};

@ApiTags('auth')
@Controller('auth')
export class AuthController {
  constructor(private readonly auth: AuthService) {}

  @Public()
  @Post('register')
  async register(@Body() dto: RegisterDto, @Req() req: Request) {
    return { user: await this.auth.register(dto, requestMeta(req)) };
  }

  @Public()
  @Post('login')
  @HttpCode(HttpStatus.OK)
  async login(
    @Body() dto: LoginDto,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    const result = await this.auth.login(dto, requestMeta(req));
    if (result.mfaRequired) return { mfaRequired: true, mfaToken: result.mfaToken };
    setRefreshCookie(res, result.refresh);
    return { accessToken: result.accessToken, user: result.user };
  }

  @Public()
  @UseGuards(CsrfHeaderGuard)
  @Post('refresh')
  @HttpCode(HttpStatus.OK)
  async refresh(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    try {
      const { accessToken, refresh } = await this.auth.refresh(
        refreshCookie(req),
        requestMeta(req),
      );
      setRefreshCookie(res, refresh);
      return { accessToken };
    } catch (err) {
      clearRefreshCookie(res);
      throw err;
    }
  }

  @Public()
  @UseGuards(CsrfHeaderGuard)
  @Post('logout')
  @HttpCode(HttpStatus.NO_CONTENT)
  async logout(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    await this.auth.logout(refreshCookie(req));
    clearRefreshCookie(res);
  }

  @ApiBearerAuth()
  @Get('me')
  me(@CurrentUser() user: AuthUser) {
    return this.auth.me(user.id);
  }

  @ApiBearerAuth()
  @Post('password')
  @HttpCode(HttpStatus.NO_CONTENT)
  changePassword(
    @CurrentUser() user: AuthUser,
    @Body() dto: PasswordChangeDto,
    @Req() req: Request,
  ) {
    return this.auth.changePassword(user.id, dto, refreshCookie(req), requestMeta(req));
  }

  @ApiBearerAuth()
  @Get('sessions')
  sessions(@CurrentUser() user: AuthUser, @Req() req: Request) {
    return this.auth.sessions(user.id, refreshCookie(req));
  }

  @ApiBearerAuth()
  @Delete('sessions/:id')
  @HttpCode(HttpStatus.NO_CONTENT)
  revokeSession(@CurrentUser() user: AuthUser, @Param('id', new ParseUUIDPipe()) id: string) {
    return this.auth.revokeSession(user.id, id);
  }
}
