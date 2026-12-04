import { type CanActivate, type ExecutionContext, Injectable, SetMetadata } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { AppException } from '../common/errors/app.exception';
import type { AuthedRequest } from '../auth/auth.types';
import { type Membership, TeamMembershipService } from './team-membership.service';

export type TeamRequest = AuthedRequest & { membership?: Membership };

export const ALLOW_ADMIN = 'flaghub:teamAllowAdmin';
/** Lets ADMINs pass TeamCaptainGuard for any team ("C/AD" routes). */
export const AllowAdmin = () => SetMetadata(ALLOW_ADMIN, true);

/** Requires the user to be in a team; attaches `req.membership`. */
@Injectable()
export class TeamGuard implements CanActivate {
  constructor(private readonly memberships: TeamMembershipService) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const req = ctx.switchToHttp().getRequest<TeamRequest>();
    if (!req.user) throw AppException.unauthorized();
    const membership = await this.memberships.find(req.user.id);
    if (!membership) throw AppException.forbidden('You must be in a team');
    req.membership = membership;
    return true;
  }
}

/**
 * Requires the user to be the CAPTAIN of the team in the `:id` route param (or, with
 * `@TeamMemberOnly`, any member of it). ADMINs pass when the route is marked `@AllowAdmin()`.
 */
@Injectable()
export class TeamCaptainGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly memberships: TeamMembershipService,
  ) {}

  protected readonly requireCaptain: boolean = true;

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const req = ctx.switchToHttp().getRequest<TeamRequest>();
    if (!req.user) throw AppException.unauthorized();
    const teamId = req.params?.id;
    const allowAdmin = this.reflector.getAllAndOverride<boolean>(ALLOW_ADMIN, [
      ctx.getHandler(),
      ctx.getClass(),
    ]);
    if (allowAdmin && req.user.role === 'ADMIN') return true;
    const membership = await this.memberships.find(req.user.id);
    if (!membership || membership.teamId !== teamId)
      throw AppException.forbidden('Not a member of this team');
    if (this.requireCaptain && membership.role !== 'CAPTAIN')
      throw AppException.forbidden('Captain only');
    req.membership = membership;
    return true;
  }
}

/** Like TeamCaptainGuard but any member of the `:id` team passes. */
@Injectable()
export class TeamMemberGuard extends TeamCaptainGuard {
  protected override readonly requireCaptain = false;
}
