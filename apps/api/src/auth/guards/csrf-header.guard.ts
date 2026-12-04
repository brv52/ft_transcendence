import { type CanActivate, type ExecutionContext, Injectable } from '@nestjs/common';
import { AUTH } from '@flaghub/shared';
import type { Request } from 'express';
import { AppException } from '../../common/errors/app.exception';

/** Cookie-authenticated endpoints additionally require `X-Requested-With: flaghub` (§10.1). */
@Injectable()
export class CsrfHeaderGuard implements CanActivate {
  canActivate(ctx: ExecutionContext): boolean {
    const req = ctx.switchToHttp().getRequest<Request>();
    if (req.headers[AUTH.csrfHeader.toLowerCase()] !== AUTH.csrfHeaderValue) {
      throw AppException.forbidden('Missing CSRF header');
    }
    return true;
  }
}
