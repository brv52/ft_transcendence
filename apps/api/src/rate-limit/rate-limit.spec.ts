import type { ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type Redis from 'ioredis';
import type { AuthedRequest } from '../auth/auth.types';
import type { AppConfig } from '../config/config.schema';
import {
  LIMITS,
  RATE_LIMIT_RULES,
  type RateLimitRule,
  SKIP_RATE_LIMIT,
} from './rate-limit.decorator';
import type { PrismaService } from '../prisma/prisma.service';
import { GlobalRateLimitGuard, RouteRateLimitGuard, rateLimitKey } from './rate-limit.guard';
import { RateLimitService } from './rate-limit.service';

const req = (o: Partial<AuthedRequest> = {}) =>
  ({ ip: '1.2.3.4', params: {}, headers: {}, ...o }) as AuthedRequest;
const user = { id: 'u1', role: 'PLAYER' as const, teamId: 't1', sv: 0 };

describe('rateLimitKey', () => {
  const rule = (by: RateLimitRule['by'], param?: string): RateLimitRule => ({
    name: 'x',
    limit: 1,
    windowSec: 1,
    by,
    param,
  });

  it('keys by ip, user or team with fallbacks', () => {
    const ipKey = rateLimitKey(rule('ip'), req({ user }));
    expect(ipKey).toBe(rateLimitKey(rule('ip'), req()));
    expect(rateLimitKey(rule('user'), req({ user }))).not.toBe(ipKey);
    expect(rateLimitKey(rule('team'), req({ user }))).not.toBe(
      rateLimitKey(rule('user'), req({ user })),
    );
    // team rule without a team falls back to the user, without a user to the ip
    expect(rateLimitKey(rule('team'), req({ user: { ...user, teamId: null } }))).toBe(
      rateLimitKey(rule('user'), req({ user })),
    );
    expect(rateLimitKey(rule('team'), req())).toBe(ipKey);
  });

  it('scopes by route param and never embeds raw identifiers', () => {
    const a = rateLimitKey(rule('team', 'id'), req({ user, params: { id: 'c1' } }));
    const b = rateLimitKey(rule('team', 'id'), req({ user, params: { id: 'c2' } }));
    expect(a).not.toBe(b);
    expect(a).toMatch(/^rl:x:[0-9a-f]{24}$/);
    expect(a).not.toContain('t1');
  });

  it('handles a missing ip', () => {
    expect(rateLimitKey(rule('ip'), req({ ip: undefined }))).toMatch(/^rl:x:/);
  });
});

describe('RateLimitService', () => {
  const multi = (result: unknown) =>
    ({ incr: () => m, pexpire: () => m, pttl: () => m, exec: async () => result }) as never;
  let m: unknown;

  it('reports counts, remaining and reset', async () => {
    const redis = {
      multi: () =>
        (m = multi([
          [null, 3],
          [null, 1],
          [null, 42_500],
        ])),
    } as unknown as Redis;
    await expect(new RateLimitService(redis).hit('k', 5, 60)).resolves.toEqual({
      allowed: true,
      count: 3,
      remaining: 2,
      resetSec: 43,
    });
    const over = {
      multi: () =>
        (m = multi([
          [null, 6],
          [null, 0],
          [null, 100],
        ])),
    } as unknown as Redis;
    await expect(new RateLimitService(over).hit('k', 5, 60)).resolves.toMatchObject({
      allowed: false,
      remaining: 0,
      resetSec: 1,
    });
  });

  it('fails open when Redis errors', async () => {
    const redis = {
      multi: () => ({
        incr: () => {
          throw new Error('ECONNREFUSED');
        },
      }),
    } as unknown as Redis;
    const svc = new RateLimitService(redis);
    jest
      .spyOn((svc as unknown as { logger: { warn: () => void } }).logger, 'warn')
      .mockImplementation();
    await expect(svc.hit('k', 5, 60)).resolves.toMatchObject({ allowed: true });
  });

  it('tolerates an empty MULTI result', async () => {
    const redis = { multi: () => (m = multi(null)) } as unknown as Redis;
    await expect(new RateLimitService(redis).hit('k', 5, 60)).resolves.toMatchObject({
      allowed: true,
      count: 0,
      resetSec: 60,
    });
  });
});

describe('rate limit guards', () => {
  function ctx(
    meta: { handler?: Record<string, unknown>; cls?: Record<string, unknown> } = {},
    r = req(),
  ) {
    const handler = () => undefined;
    class Cls {}
    for (const [k, v] of Object.entries(meta.handler ?? {})) Reflect.defineMetadata(k, v, handler);
    for (const [k, v] of Object.entries(meta.cls ?? {})) Reflect.defineMetadata(k, v, Cls);
    const res = { setHeader: jest.fn() };
    return {
      res,
      ctx: {
        getType: () => 'http',
        getHandler: () => handler,
        getClass: () => Cls,
        switchToHttp: () => ({ getRequest: () => r, getResponse: () => res }),
      } as unknown as ExecutionContext,
    };
  }
  const limiter = { hit: jest.fn() } as unknown as jest.Mocked<RateLimitService>;
  const cfg = (enabled = true) => ({ RATE_LIMIT_ENABLED: enabled }) as AppConfig;
  const findUnique = jest.fn();
  const prisma = { teamMember: { findUnique } } as unknown as PrismaService;
  const guard = (enabled = true) =>
    new RouteRateLimitGuard(new Reflector(), limiter, cfg(enabled), prisma);
  const global = () => new GlobalRateLimitGuard(new Reflector(), limiter, cfg());
  const ok = { allowed: true, count: 1, remaining: 9, resetSec: 60 };

  beforeEach(() => {
    limiter.hit.mockResolvedValue(ok);
    findUnique.mockReset();
  });

  it('global guard applies only the 300/min per-IP rule', async () => {
    const { ctx: c } = ctx({ handler: { [RATE_LIMIT_RULES]: [LIMITS.auth] } });
    await expect(global().canActivate(c)).resolves.toBe(true);
    expect(limiter.hit.mock.calls.map((x) => [x[1], x[2]])).toEqual([[300, 60]]);
  });

  it('route guard applies class then handler rules, setting headers', async () => {
    const { ctx: c, res } = ctx(
      {
        cls: { [RATE_LIMIT_RULES]: [LIMITS.refresh] },
        handler: { [RATE_LIMIT_RULES]: [LIMITS.auth] },
      },
      req({ cookies: { fh_rt: 'x' } } as never),
    );
    await expect(guard().canActivate(c)).resolves.toBe(true);
    expect(limiter.hit.mock.calls.map((x) => [x[1], x[2]])).toEqual([
      [30, 60],
      [10, 60],
    ]);
    expect(res.setHeader).toHaveBeenCalledWith('X-RateLimit-Limit', '10');
  });

  it('route guard is a no-op without rules', async () => {
    await expect(guard().canActivate(ctx().ctx)).resolves.toBe(true);
    expect(limiter.hit).not.toHaveBeenCalled();
  });

  it('throws 429 RATE_LIMITED with Retry-After when a rule is exceeded', async () => {
    limiter.hit.mockResolvedValueOnce({ allowed: false, count: 11, remaining: 0, resetSec: 17 });
    const { ctx: c, res } = ctx({ handler: { [RATE_LIMIT_RULES]: [LIMITS.auth] } });
    await expect(guard().canActivate(c)).rejects.toMatchObject({
      status: 429,
      code: 'RATE_LIMITED',
      details: { limit: 'auth', retryAfterSec: 17 },
    });
    expect(res.setHeader).toHaveBeenCalledWith('Retry-After', '17');
  });

  it('is skipped when disabled, for @SkipRateLimit routes and non-http contexts', async () => {
    await expect(guard(false).canActivate(ctx().ctx)).resolves.toBe(true);
    await expect(guard().canActivate(ctx({ cls: { [SKIP_RATE_LIMIT]: true } }).ctx)).resolves.toBe(
      true,
    );
    const ws = { ...ctx().ctx, getType: () => 'ws' } as unknown as ExecutionContext;
    await expect(guard().canActivate(ws)).resolves.toBe(true);
    expect(limiter.hit).not.toHaveBeenCalled();
  });

  it('team rules use the current membership, not the possibly stale token claim', async () => {
    const fresh0 = { ...user, teamId: null };
    const rules = { handler: { [RATE_LIMIT_RULES]: [LIMITS.submit] } };
    findUnique.mockResolvedValueOnce({ teamId: 't9' });
    await guard().canActivate(ctx(rules, req({ user: fresh0, params: { id: 'c1' } })).ctx);
    expect(findUnique).toHaveBeenCalledWith({ where: { userId: 'u1' }, select: { teamId: true } });
    const fresh = rateLimitKey(LIMITS.submit, req({ user: fresh0, params: { id: 'c1' } }), 't9');
    expect(limiter.hit.mock.calls[0]![0]).toBe(fresh);

    // Left the team since the token was issued → per-user budget.
    findUnique.mockResolvedValueOnce(null);
    const stale = { ...user, teamId: 'gone' };
    await guard().canActivate(ctx(rules, req({ user: stale, params: { id: 'c1' } })).ctx);
    expect(limiter.hit.mock.calls[1]![0]).toBe(
      rateLimitKey({ ...LIMITS.submit, by: 'user' }, req({ user, params: { id: 'c1' } })),
    );
  });

  it('does not query membership for anonymous requests or non-team rules', async () => {
    await guard().canActivate(ctx({ handler: { [RATE_LIMIT_RULES]: [LIMITS.submit] } }).ctx);
    await guard().canActivate(
      ctx({ handler: { [RATE_LIMIT_RULES]: [LIMITS.auth] } }, req({ user })).ctx,
    );
    expect(findUnique).not.toHaveBeenCalled();
  });

  it('skips a rule whose `unless` matches the request (refresh without a cookie)', async () => {
    const rules = { handler: { [RATE_LIMIT_RULES]: [LIMITS.refresh] } };
    await guard().canActivate(ctx(rules, req({ cookies: {} } as never)).ctx);
    expect(limiter.hit).not.toHaveBeenCalled();
    await guard().canActivate(ctx(rules, req({ cookies: { fh_rt: 'x' } } as never)).ctx);
    expect(limiter.hit).toHaveBeenCalledTimes(1);
  });
});
