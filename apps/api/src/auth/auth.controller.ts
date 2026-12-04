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
  MfaVerifyDto as MfaVerifySchema,
  PasswordChangeDto as PasswordChangeSchema,
  RegisterDto as RegisterSchema,
  TwoFaCodeDto as TwoFaCodeSchema,
  TwoFaDisableDto as TwoFaDisableSchema,
} from '@flaghub/shared';
import type { Request, Response } from 'express';
import { createZodDto } from 'nestjs-zod';
import { LIMITS, RateLimit } from '../rate-limit/rate-limit.decorator';
import { AuthService } from './auth.service';
import { type AuthUser, requestMeta } from './auth.types';
import { CurrentUser } from './decorators/current-user.decorator';
import { Public } from './decorators/public.decorator';
import { CsrfHeaderGuard } from './guards/csrf-header.guard';
import type { IssuedRefresh } from './refresh-token.service';
import { TwoFactorService } from './two-factor.service';

class RegisterDto extends createZodDto(RegisterSchema) {}
class LoginDto extends createZodDto(LoginSchema) {}
class PasswordChangeDto extends createZodDto(PasswordChangeSchema) {}
class MfaVerifyDto extends createZodDto(MfaVerifySchema) {}
class TwoFaCodeDto extends createZodDto(TwoFaCodeSchema) {}
class TwoFaDisableDto extends createZodDto(TwoFaDisableSchema) {}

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
  constructor(
    private readonly auth: AuthService,
    private readonly twoFactor: TwoFactorService,
  ) {}

  @Public()
  @RateLimit(LIMITS.auth)
  @Post('register')
  async register(@Body() dto: RegisterDto, @Req() req: Request) {
    return { user: await this.auth.register(dto, requestMeta(req)) };
  }

  @Public()
  @RateLimit(LIMITS.auth)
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
  @RateLimit(LIMITS.refresh)
  @Post('refresh')
  @HttpCode(HttpStatus.OK)
  async refresh(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const token = refreshCookie(req);
    // No cookie = a guest, not an error: the SPA asks on every load and a 401 would show up in
    // the browser console as a failed request.
    if (!token) {
      res.status(HttpStatus.NO_CONTENT);
      return undefined;
    }
    try {
      const { accessToken, refresh } = await this.auth.refresh(token, requestMeta(req));
      setRefreshCookie(res, refresh);
      return { accessToken };
    } catch (err) {
      clearRefreshCookie(res);
      throw err;
    }
  }

  @Public()
  @UseGuards(CsrfHeaderGuard)
  @RateLimit(LIMITS.refresh)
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
  @RateLimit(LIMITS.auth)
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

  @Public()
  @RateLimit(LIMITS.auth)
  @Post('2fa/verify')
  @HttpCode(HttpStatus.OK)
  async verify2fa(
    @Body() dto: MfaVerifyDto,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    const session = await this.twoFactor.verifyLogin(dto, requestMeta(req));
    setRefreshCookie(res, session.refresh);
    return { accessToken: session.accessToken, user: session.user };
  }

  @ApiBearerAuth()
  @RateLimit(LIMITS.auth)
  @Post('2fa/setup')
  @HttpCode(HttpStatus.OK)
  setup2fa(@CurrentUser() user: AuthUser) {
    return this.twoFactor.setup(user.id);
  }

  @ApiBearerAuth()
  @RateLimit(LIMITS.auth)
  @Post('2fa/enable')
  @HttpCode(HttpStatus.OK)
  enable2fa(@CurrentUser() user: AuthUser, @Body() dto: TwoFaCodeDto, @Req() req: Request) {
    return this.twoFactor.enable(user.id, dto.code, refreshCookie(req), requestMeta(req));
  }

  @ApiBearerAuth()
  @RateLimit(LIMITS.auth)
  @Post('2fa/disable')
  @HttpCode(HttpStatus.NO_CONTENT)
  disable2fa(@CurrentUser() user: AuthUser, @Body() dto: TwoFaDisableDto, @Req() req: Request) {
    return this.twoFactor.disable(
      user.id,
      dto.password,
      dto.code,
      refreshCookie(req),
      requestMeta(req),
    );
  }

  @ApiBearerAuth()
  @RateLimit(LIMITS.auth)
  @Post('2fa/recovery-codes')
  @HttpCode(HttpStatus.OK)
  recoveryCodes(@CurrentUser() user: AuthUser, @Body() dto: TwoFaCodeDto, @Req() req: Request) {
    return this.twoFactor.regenerateRecoveryCodes(user.id, dto.code, requestMeta(req));
  }
}
