import { levelForXp, type MeUser } from '@flaghub/shared';
import type { User } from '@prisma/client';

export function fileUrl(id: string): string;
export function fileUrl(id: string | null | undefined): string | null;
export function fileUrl(id: string | null | undefined): string | null {
  return id ? `/api/v1/files/${id}` : null;
}

/** Compact user reference for WebSocket payloads. */
export const wsUser = (u: { id: string; username: string; avatarFileId: string | null }) => ({
  id: u.id,
  username: u.username,
  avatarUrl: fileUrl(u.avatarFileId),
});

/** The authenticated user's own view (never includes hashes or secrets). */
export function toMeUser(u: User): MeUser {
  return {
    id: u.id,
    email: u.email,
    username: u.username,
    role: u.role,
    bio: u.bio,
    country: u.country,
    avatarUrl: fileUrl(u.avatarFileId),
    xp: u.xp,
    level: levelForXp(u.xp),
    totpEnabled: u.totpEnabled,
    createdAt: u.createdAt.toISOString(),
  };
}
