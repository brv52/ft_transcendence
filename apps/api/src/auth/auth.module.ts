import { Global, Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { AuthController } from './auth.controller';
import { AuthService } from './auth.service';
import { JwtAuthGuard } from './guards/jwt-auth.guard';
import { LockoutService } from './lockout.service';
import { PasswordService } from './password.service';
import { RefreshTokenService } from './refresh-token.service';
import { SessionVersionService } from './session-version.service';
import { TokenService } from './token.service';
import { TwoFactorService } from './two-factor.service';

@Global()
@Module({
  controllers: [AuthController],
  providers: [
    AuthService,
    PasswordService,
    TokenService,
    RefreshTokenService,
    SessionVersionService,
    LockoutService,
    TwoFactorService,
    { provide: APP_GUARD, useClass: JwtAuthGuard },
  ],
  exports: [
    AuthService,
    PasswordService,
    TokenService,
    RefreshTokenService,
    SessionVersionService,
    TwoFactorService,
  ],
})
export class AuthModule {}
