import { z } from 'zod';
import { ROLES } from '../constants/enums';
import { Email, Password, Username } from './auth';
import { PaginationQuery, QueryBool } from './common';

export const CountryCode = z
  .string()
  .regex(/^[A-Za-z]{2}$/, 'ISO 3166-1 alpha-2 code')
  .transform((s) => s.toUpperCase());

export const ProfileUpdateDto = z
  .object({
    username: Username.optional(),
    bio: z.string().max(280).nullable().optional(),
    country: CountryCode.nullable().optional(),
  })
  .strict();
export type ProfileUpdateDto = z.infer<typeof ProfileUpdateDto>;

export const DeleteAccountDto = z.object({ password: z.string().min(1).max(128) });

export const AdminUserCreateDto = z.object({
  email: Email,
  username: Username,
  password: Password,
  role: z.enum(ROLES).default('PLAYER'),
});
export type AdminUserCreateDto = z.infer<typeof AdminUserCreateDto>;

export const AdminUserUpdateDto = z
  .object({
    role: z.enum(ROLES).optional(),
    banned: z
      .object({ reason: z.string().min(1).max(500) })
      .nullable()
      .optional(),
    email: Email.optional(),
    username: Username.optional(),
  })
  .strict()
  .refine((v) => Object.keys(v).length > 0, { message: 'Nothing to update' });
export type AdminUserUpdateDto = z.infer<typeof AdminUserUpdateDto>;

const SearchTerm = z.string().trim().max(64).optional();

/** GET /users */
export const UserListQuery = PaginationQuery.extend({ q: SearchTerm });
export type UserListQuery = z.infer<typeof UserListQuery>;

/** GET /admin/users */
export const AdminUserListQuery = PaginationQuery.extend({
  q: SearchTerm,
  role: z.enum(ROLES).optional(),
  banned: QueryBool.optional(),
});
export type AdminUserListQuery = z.infer<typeof AdminUserListQuery>;
