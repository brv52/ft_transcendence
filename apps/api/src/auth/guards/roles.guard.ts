import { type CanActivate, type ExecutionContext, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Role } from '@flaghub/shared';
import { AppException } from '../../common/errors/app.exception';
import type { AuthedRequest } from '../auth.types';
import { ROLES_KEY } from '../decorators/roles.decorator';

/** Global guard (after JwtAuthGuard): enforces @Roles(...). Routes without @Roles pass. */
@Injectable()
export class RolesGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(ctx: ExecutionContext): boolean {
    if (ctx.getType() !== 'http') return true;
    const roles = this.reflector.getAllAndOverride<Role[] | undefined>(ROLES_KEY, [
      ctx.getHandler(),
      ctx.getClass(),
    ]);
    if (!roles || roles.length === 0) return true;
    const user = ctx.switchToHttp().getRequest<AuthedRequest>().user;
    if (!user) throw AppException.unauthorized();
    if (!roles.includes(user.role)) throw AppException.forbidden('Insufficient role');
    return true;
  }
}
