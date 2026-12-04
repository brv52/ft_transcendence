import { z } from 'zod';
import { PaginationQuery } from './common';

const IsoDate = z.coerce.date();

export const CtfConfigUpdateDto = z
  .object({
    name: z.string().trim().min(1).max(80).optional(),
    startsAt: IsoDate.nullable().optional(),
    endsAt: IsoDate.nullable().optional(),
    freezeAt: IsoDate.nullable().optional(),
    registrationOpen: z.boolean().optional(),
    maxTeamSize: z.number().int().min(1).max(50).optional(),
  })
  .strict()
  .superRefine((v, ctx) => {
    if (v.startsAt && v.endsAt && v.startsAt >= v.endsAt) {
      ctx.addIssue({ code: 'custom', path: ['endsAt'], message: 'Must be after startsAt' });
    }
    if (v.freezeAt && v.startsAt && v.freezeAt < v.startsAt) {
      ctx.addIssue({ code: 'custom', path: ['freezeAt'], message: 'Must be after startsAt' });
    }
    if (v.freezeAt && v.endsAt && v.freezeAt > v.endsAt) {
      ctx.addIssue({ code: 'custom', path: ['freezeAt'], message: 'Must be before endsAt' });
    }
  });
export type CtfConfigUpdateDto = z.infer<typeof CtfConfigUpdateDto>;

export const AnnouncementCreateDto = z.object({
  title: z.string().trim().min(1).max(120),
  body: z.string().trim().min(1).max(2000),
});
export type AnnouncementCreateDto = z.infer<typeof AnnouncementCreateDto>;

export const AuditLogQuery = PaginationQuery.extend({
  action: z.string().max(64).optional(),
  actorId: z.string().uuid().optional(),
  from: IsoDate.optional(),
  to: IsoDate.optional(),
});
export type AuditLogQuery = z.infer<typeof AuditLogQuery>;

/** Query-string boolean: true/false/1/0 (and real booleans). */
const QueryBool = z
  .union([z.boolean(), z.enum(['true', 'false', '1', '0'])])
  .transform((v) => v === true || v === 'true' || v === '1');

export const AdminInstanceListQuery = PaginationQuery.extend({
  status: z.enum(['STARTING', 'RUNNING', 'STOPPING', 'STOPPED', 'FAILED']).optional(),
  /** Shortcut for STARTING + RUNNING + STOPPING. */
  active: QueryBool.optional(),
  teamId: z.string().uuid().optional(),
  challengeId: z.string().uuid().optional(),
});
export type AdminInstanceListQuery = z.infer<typeof AdminInstanceListQuery>;

export const FlagShareAlertQuery = PaginationQuery.extend({
  resolved: QueryBool.optional(),
  challengeId: z.string().uuid().optional(),
});
export type FlagShareAlertQuery = z.infer<typeof FlagShareAlertQuery>;
