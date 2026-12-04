import { SetMetadata } from '@nestjs/common';
import type { Role } from '@flaghub/shared';

export const ROLES_KEY = 'flaghub:roles';

/** Restricts a route/controller to the given global roles (checked by RolesGuard). */
export const Roles = (...roles: Role[]) => SetMetadata(ROLES_KEY, roles);
