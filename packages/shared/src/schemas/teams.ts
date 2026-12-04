import { z } from 'zod';
import { Username } from './auth';
import { PaginationQuery } from './common';

export const TeamName = z
  .string()
  .trim()
  .min(3)
  .max(32)
  .regex(/^[\w .-]+$/, 'Letters, digits, spaces, "_", "." and "-" only');

export const TeamCreateDto = z.object({
  name: TeamName,
  description: z.string().max(500).optional(),
});
export type TeamCreateDto = z.infer<typeof TeamCreateDto>;

export const TeamUpdateDto = z
  .object({ name: TeamName.optional(), description: z.string().max(500).nullable().optional() })
  .strict()
  .refine((v) => Object.keys(v).length > 0, { message: 'Nothing to update' });
export type TeamUpdateDto = z.infer<typeof TeamUpdateDto>;

/** 12-char RFC 4648 base32 (A–Z, 2–7). Input is normalized to upper case. */
export const InviteCode = z
  .string()
  .trim()
  .toUpperCase()
  .pipe(z.string().regex(/^[A-Z2-7]{12}$/, 'Invalid invite code'));

export const JoinTeamDto = z.object({ inviteCode: InviteCode });
export type JoinTeamDto = z.infer<typeof JoinTeamDto>;

export const TeamInviteCreateDto = z.object({ username: Username });
export type TeamInviteCreateDto = z.infer<typeof TeamInviteCreateDto>;

export const TeamMemberUpdateDto = z.object({ role: z.literal('CAPTAIN') });
export type TeamMemberUpdateDto = z.infer<typeof TeamMemberUpdateDto>;

/** URL-safe slug derived from a team name. */
export function slugify(name: string): string {
  return name
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
}

/** GET /teams */
export const TeamListQuery = PaginationQuery.extend({ q: z.string().trim().max(64).optional() });
export type TeamListQuery = z.infer<typeof TeamListQuery>;
