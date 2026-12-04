import { SetMetadata } from '@nestjs/common';

export const IS_PUBLIC = 'flaghub:isPublic';
export const OPTIONAL_AUTH = 'flaghub:optionalAuth';

/** No authentication required (the guard is skipped). */
export const Public = () => SetMetadata(IS_PUBLIC, true);

/** Authentication is parsed when present (guest otherwise). */
export const OptionalAuth = () => SetMetadata(OPTIONAL_AUTH, true);
