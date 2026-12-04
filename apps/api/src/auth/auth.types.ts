import type { Role } from '@flaghub/shared';
import type { Request } from 'express';

export interface AuthUser {
  id: string;
  role: Role;
  teamId: string | null;
  sv: number;
}

export type AuthedRequest = Request & { user?: AuthUser; id?: string };

export interface RequestMeta {
  ip?: string;
  userAgent?: string;
}

export function requestMeta(req: Request): RequestMeta {
  const ua = req.headers['user-agent'];
  return { ip: req.ip, userAgent: typeof ua === 'string' ? ua : undefined };
}
