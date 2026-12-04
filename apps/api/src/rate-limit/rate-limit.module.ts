import { Global, Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { GlobalRateLimitGuard, RouteRateLimitGuard } from './rate-limit.guard';
import { RateLimitService } from './rate-limit.service';

/**
 * APP_GUARDs run in module registration order: import GlobalRateLimitModule before AuthModule
 * and RateLimitModule after it.
 */
@Global()
@Module({
  providers: [RateLimitService, { provide: APP_GUARD, useClass: GlobalRateLimitGuard }],
  exports: [RateLimitService],
})
export class GlobalRateLimitModule {}

@Module({ providers: [{ provide: APP_GUARD, useClass: RouteRateLimitGuard }] })
export class RateLimitModule {}
