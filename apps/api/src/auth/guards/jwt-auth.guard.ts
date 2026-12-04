import { type CanActivate, type ExecutionContext, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { AppException } from '../../common/errors/app.exception';
import { PrismaService } from '../../prisma/prisma.service';
import type { AuthedRequest } from '../auth.types';
import { IS_PUBLIC, OPTIONAL_AUTH } from '../decorators/public.decorator';
import { SessionVersionService } from '../session-version.service';
import { TokenError, TokenService } from '../token.service';

/**
 * Global guard: verifies the Bearer access token and its session version. Routes opt out with
 * @Public() or accept guests with @OptionalAuth().
 */
@Injectable()
export class JwtAuthGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly tokens: TokenService,
    private readonly sessions: SessionVersionService,
    private readonly prisma: PrismaService,
  ) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    if (ctx.getType() !== 'http') return true;
    const targets = [ctx.getHandler(), ctx.getClass()];
    if (this.reflector.getAllAndOverride<boolean>(IS_PUBLIC, targets)) return true;
    const optional = this.reflector.getAllAndOverride<boolean>(OPTIONAL_AUTH, targets) ?? false;

    const req = ctx.switchToHttp().getRequest<AuthedRequest>();
    const header = req.headers.authorization;
    if (!header) {
      if (optional) return true;
      throw AppException.unauthorized();
    }
    const [scheme, token] = header.split(' ');
    if (scheme !== 'Bearer' || !token)
      throw AppException.unauthorized('Malformed Authorization header');

    let claims;
    try {
      claims = await this.tokens.verifyAccess(token);
    } catch (err) {
      throw AppException.unauthorized(
        err instanceof TokenError && err.reason === 'expired' ? 'Token expired' : 'Invalid token',
      );
    }
    const current = await this.sessions.get(claims.sub);
    if (current === null || current !== claims.sv) {
      // Bans bump the session version; tell banned users why (§9: 401 + BANNED).
      const user =
        current === null
          ? null
          : await this.prisma.user.findUnique({
              where: { id: claims.sub },
              select: { bannedAt: true },
            });
      if (user?.bannedAt) throw AppException.unauthorized('Account is banned', 'BANNED');
      throw AppException.unauthorized('Session revoked');
    }

    req.user = { id: claims.sub, role: claims.role, teamId: claims.tid, sv: claims.sv };
    return true;
  }
}
