import {
  type CanActivate,
  type ExecutionContext,
  HttpStatus,
  Inject,
  Injectable,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Response } from 'express';
import { createHash } from 'node:crypto';
import type { AuthedRequest } from '../auth/auth.types';
import { AppException } from '../common/errors/app.exception';
import { APP_CONFIG } from '../config/config.module';
import type { AppConfig } from '../config/config.schema';
import { PrismaService } from '../prisma/prisma.service';
import {
  LIMITS,
  RATE_LIMIT_RULES,
  type RateLimitRule,
  SKIP_RATE_LIMIT,
} from './rate-limit.decorator';
import { RateLimitService } from './rate-limit.service';

/** Builds the counter identity for a rule; null when the rule cannot apply. */
export function rateLimitKey(
  rule: RateLimitRule,
  req: AuthedRequest,
  teamId: string | null | undefined = req.user?.teamId,
): string {
  const ip = req.ip ?? 'unknown';
  let subject: string;
  if (rule.by === 'team' && req.user && teamId) subject = `team:${teamId}`;
  else if ((rule.by === 'team' || rule.by === 'user') && req.user) subject = `user:${req.user.id}`;
  else subject = `ip:${ip}`;
  const scope = rule.param ? `:${String(req.params?.[rule.param] ?? '')}` : '';
  const digest = createHash('sha1').update(`${subject}${scope}`).digest('hex').slice(0, 24);
  return `rl:${rule.name}:${digest}`;
}

abstract class BaseRateLimitGuard implements CanActivate {
  constructor(
    protected readonly reflector: Reflector,
    protected readonly limiter: RateLimitService,
    protected readonly config: AppConfig,
  ) {}

  protected abstract rules(ctx: ExecutionContext): RateLimitRule[];

  /** Team used by `team` rules; defaults to the access-token claim. */
  protected team(req: AuthedRequest): Promise<string | null | undefined> {
    return Promise.resolve(req.user?.teamId);
  }

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    if (ctx.getType() !== 'http' || !this.config.RATE_LIMIT_ENABLED) return true;
    if (
      this.reflector.getAllAndOverride<boolean>(SKIP_RATE_LIMIT, [ctx.getHandler(), ctx.getClass()])
    )
      return true;
    const req = ctx.switchToHttp().getRequest<AuthedRequest>();
    const res = ctx.switchToHttp().getResponse<Response>();
    const rules = this.rules(ctx).filter((r) => !r.unless?.(req));
    const teamId = rules.some((x) => x.by === 'team') ? await this.team(req) : undefined;
    for (const rule of rules) {
      const r = await this.limiter.hit(rateLimitKey(rule, req, teamId), rule.limit, rule.windowSec);
      res.setHeader('X-RateLimit-Limit', String(rule.limit));
      res.setHeader('X-RateLimit-Remaining', String(r.remaining));
      res.setHeader('X-RateLimit-Reset', String(r.resetSec));
      if (!r.allowed) {
        res.setHeader('Retry-After', String(r.resetSec));
        throw new AppException(
          HttpStatus.TOO_MANY_REQUESTS,
          'RATE_LIMITED',
          'Too many requests, slow down',
          {
            limit: rule.name,
            retryAfterSec: r.resetSec,
          },
        );
      }
    }
    return true;
  }
}

/** Global per-IP limit; registered before the auth guard so anonymous traffic is counted too. */
@Injectable()
export class GlobalRateLimitGuard extends BaseRateLimitGuard {
  constructor(
    reflector: Reflector,
    limiter: RateLimitService,
    @Inject(APP_CONFIG) config: AppConfig,
  ) {
    super(reflector, limiter, config);
  }

  protected rules(): RateLimitRule[] {
    return [LIMITS.global];
  }
}

/** @RateLimit rules; registered after the auth guard so user/team-scoped rules see req.user. */
@Injectable()
export class RouteRateLimitGuard extends BaseRateLimitGuard {
  constructor(
    reflector: Reflector,
    limiter: RateLimitService,
    @Inject(APP_CONFIG) config: AppConfig,
    private readonly prisma: PrismaService,
  ) {
    super(reflector, limiter, config);
  }

  /** The token's `tid` can be 15 minutes stale: a fresh teammate must share the team budget. */
  protected override async team(req: AuthedRequest): Promise<string | null | undefined> {
    if (!req.user) return undefined;
    const m = await this.prisma.teamMember.findUnique({
      where: { userId: req.user.id },
      select: { teamId: true },
    });
    return m?.teamId ?? null;
  }

  protected rules(ctx: ExecutionContext): RateLimitRule[] {
    return [
      ...(this.reflector.get<RateLimitRule[]>(RATE_LIMIT_RULES, ctx.getClass()) ?? []),
      ...(this.reflector.get<RateLimitRule[]>(RATE_LIMIT_RULES, ctx.getHandler()) ?? []),
    ];
  }
}
