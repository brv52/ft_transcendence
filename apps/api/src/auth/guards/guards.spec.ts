import type { ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { PrismaService } from '../../prisma/prisma.service';
import type { SessionVersionService } from '../session-version.service';
import { TokenService } from '../token.service';
import type { AppSecrets } from '../../secrets/secrets.types';
import { IS_PUBLIC, OPTIONAL_AUTH } from '../decorators/public.decorator';
import { CsrfHeaderGuard } from './csrf-header.guard';
import { JwtAuthGuard } from './jwt-auth.guard';
import { RolesGuard } from './roles.guard';
import { ROLES_KEY } from '../decorators/roles.decorator';

const tokens = new TokenService({
  jwtAccessSecret: 'a'.repeat(48),
  jwtMfaSecret: 'm'.repeat(48),
} as AppSecrets);

function ctx(
  headers: Record<string, string> = {},
  meta: Record<string, boolean> = {},
  type = 'http',
) {
  const req: { headers: Record<string, string>; user?: unknown } = { headers };
  const handler = () => undefined;
  for (const [k, v] of Object.entries(meta)) Reflect.defineMetadata(k, v, handler);
  return {
    req,
    ctx: {
      getType: () => type,
      getHandler: () => handler,
      getClass: () => class {},
      switchToHttp: () => ({ getRequest: () => req }),
    } as unknown as ExecutionContext,
  };
}

describe('JwtAuthGuard', () => {
  const sv = { get: jest.fn() } as unknown as jest.Mocked<SessionVersionService>;
  const findUnique = jest.fn().mockResolvedValue({ bannedAt: null });
  const guard = new JwtAuthGuard(new Reflector(), tokens, sv, {
    user: { findUnique },
  } as unknown as PrismaService);
  const bearer = async (o: Partial<{ sv: number }> = {}) =>
    `Bearer ${await tokens.signAccess({ sub: 'u1', role: 'PLAYER', tid: 't1', sv: o.sv ?? 2 })}`;

  beforeEach(() => sv.get.mockResolvedValue(2));

  it('authenticates a valid token and attaches the user', async () => {
    const { req, ctx: c } = ctx({ authorization: await bearer() });
    await expect(guard.canActivate(c)).resolves.toBe(true);
    expect(req.user).toEqual({ id: 'u1', role: 'PLAYER', teamId: 't1', sv: 2 });
  });

  it('skips public routes and non-http contexts', async () => {
    await expect(guard.canActivate(ctx({}, { [IS_PUBLIC]: true }).ctx)).resolves.toBe(true);
    await expect(guard.canActivate(ctx({}, {}, 'ws').ctx)).resolves.toBe(true);
  });

  it('lets guests through optional-auth routes but still validates a provided token', async () => {
    const guest = ctx({}, { [OPTIONAL_AUTH]: true });
    await expect(guard.canActivate(guest.ctx)).resolves.toBe(true);
    expect(guest.req.user).toBeUndefined();
    await expect(
      guard.canActivate(ctx({ authorization: 'Bearer junk' }, { [OPTIONAL_AUTH]: true }).ctx),
    ).rejects.toMatchObject({ status: 401 });
  });

  it.each([
    [{}, 'Unauthorized'],
    [{ authorization: 'Basic abc' }, 'Malformed Authorization header'],
    [{ authorization: 'Bearer' }, 'Malformed Authorization header'],
    [{ authorization: 'Bearer junk' }, 'Invalid token'],
  ])('rejects %p', async (headers, message) => {
    await expect(guard.canActivate(ctx(headers).ctx)).rejects.toMatchObject({
      status: 401,
      message,
    });
  });

  it('reports expired tokens distinctly', async () => {
    const t = await tokens.signAccess({ sub: 'u1', role: 'PLAYER', tid: null, sv: 2 }, -5);
    await expect(
      guard.canActivate(ctx({ authorization: `Bearer ${t}` }).ctx),
    ).rejects.toMatchObject({ message: 'Token expired' });
  });

  it('reports BANNED when the stale session belongs to a banned user', async () => {
    sv.get.mockResolvedValueOnce(3);
    findUnique.mockResolvedValueOnce({ bannedAt: new Date() });
    await expect(
      guard.canActivate(ctx({ authorization: await bearer() }).ctx),
    ).rejects.toMatchObject({ status: 401, code: 'BANNED' });
  });

  it('rejects a stale session version or a deleted user', async () => {
    sv.get.mockResolvedValueOnce(3);
    await expect(
      guard.canActivate(ctx({ authorization: await bearer() }).ctx),
    ).rejects.toMatchObject({ message: 'Session revoked' });
    sv.get.mockResolvedValueOnce(null);
    await expect(
      guard.canActivate(ctx({ authorization: await bearer() }).ctx),
    ).rejects.toMatchObject({ message: 'Session revoked' });
  });
});

describe('CsrfHeaderGuard', () => {
  const g = new CsrfHeaderGuard();
  it('requires X-Requested-With: flaghub', () => {
    expect(g.canActivate(ctx({ 'x-requested-with': 'flaghub' }).ctx)).toBe(true);
    expect(() => g.canActivate(ctx({}).ctx)).toThrow('Missing CSRF header');
    expect(() => g.canActivate(ctx({ 'x-requested-with': 'XMLHttpRequest' }).ctx)).toThrow();
  });
});

describe('RolesGuard', () => {
  const g = new RolesGuard(new Reflector());
  const withUser = (role: string | null, roles?: string[]) => {
    const c = ctx({}, {});
    if (role) c.req.user = { id: 'u', role, teamId: null, sv: 0 };
    if (roles) Reflect.defineMetadata(ROLES_KEY, roles, c.ctx.getHandler());
    return c.ctx;
  };

  it('passes routes without @Roles and non-http contexts', () => {
    expect(g.canActivate(withUser('PLAYER'))).toBe(true);
    expect(g.canActivate(ctx({}, {}, 'ws').ctx)).toBe(true);
  });

  it('allows listed roles and rejects others with 403', () => {
    expect(g.canActivate(withUser('ADMIN', ['ADMIN']))).toBe(true);
    expect(g.canActivate(withUser('AUTHOR', ['AUTHOR', 'ADMIN']))).toBe(true);
    expect(() => g.canActivate(withUser('PLAYER', ['ADMIN']))).toThrow('Insufficient role');
  });

  it('rejects guests on role-restricted routes with 401', () => {
    expect(() => g.canActivate(withUser(null, ['ADMIN']))).toThrow(
      expect.objectContaining({ status: 401 }),
    );
  });

  it('treats an empty role list as unrestricted', () => {
    expect(g.canActivate(withUser('PLAYER', []))).toBe(true);
  });
});
