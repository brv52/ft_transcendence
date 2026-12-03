import { z } from 'zod';
import {
  type CHALLENGE_STATES,
  DIFFICULTIES,
  FLAG_TYPES,
  INSTANCE_TYPES,
  SCORING_TYPES,
} from '../constants/enums';
import { CHALLENGE } from '../constants/limits';

export const Slug = z
  .string()
  .regex(/^[a-z0-9-]{3,64}$/, 'Lowercase letters, digits and "-" (3–64)');
export const ImageName = z.string().regex(/^flaghub\/chal-[a-z0-9-]+:[\w.-]+$/);
export const FlagPrefix = z.string().regex(/^[A-Za-z0-9_]{1,16}$/);

export const FlagSubmitDto = z.object({ flag: z.string().min(1).max(256) });
export type FlagSubmitDto = z.infer<typeof FlagSubmitDto>;

/** True if `source` compiles as a JS RegExp. The API additionally validates with RE2. */
export function isValidRegex(source: string): boolean {
  try {
    new RegExp(source);
    return true;
  } catch {
    return false;
  }
}

const ChallengeBase = z.object({
  title: z.string().trim().min(3).max(120),
  slug: Slug,
  description: z.string().max(CHALLENGE.descriptionMax),
  categoryId: z.string().uuid(),
  difficulty: z.enum(DIFFICULTIES),
  scoringType: z.enum(SCORING_TYPES),
  initialValue: z.number().int().min(10).max(2000),
  minimumValue: z.number().int().min(1).max(2000),
  decay: z.number().int().min(1).max(1000),
  flagType: z.enum(FLAG_TYPES),
  flag: z.string().min(1).max(256).optional(),
  flagRegex: z.string().min(1).max(256).optional(),
  flagPrefix: FlagPrefix.optional(),
  instanceType: z.enum(INSTANCE_TYPES),
  imageName: ImageName.optional(),
  internalPort: z.number().int().min(1).max(65535).optional(),
  instanceTtlSec: z
    .number()
    .int()
    .min(CHALLENGE.minInstanceTtlSec)
    .max(CHALLENGE.maxInstanceTtlSec)
    .optional(),
});

type ChallengeShape = z.infer<typeof ChallengeBase>;

/**
 * Cross-field rules shared by create and update. `requireFlagValue` is false on update because
 * the stored flag is never returned to the client ("set" semantics).
 */
function challengeRules(
  v: Partial<ChallengeShape>,
  ctx: z.RefinementCtx,
  requireFlagValue: boolean,
) {
  if (
    v.minimumValue !== undefined &&
    v.initialValue !== undefined &&
    v.minimumValue > v.initialValue
  ) {
    ctx.addIssue({ code: 'custom', path: ['minimumValue'], message: 'Must be ≤ initialValue' });
  }
  if (v.flagType === 'STATIC' && requireFlagValue && !v.flag) {
    ctx.addIssue({ code: 'custom', path: ['flag'], message: 'Required for STATIC flags' });
  }
  if (v.flagType === 'REGEX') {
    if (!v.flagRegex) {
      ctx.addIssue({ code: 'custom', path: ['flagRegex'], message: 'Required for REGEX flags' });
    } else if (!isValidRegex(v.flagRegex)) {
      ctx.addIssue({ code: 'custom', path: ['flagRegex'], message: 'Invalid regular expression' });
    }
  }
  if (v.flagType === 'DYNAMIC' && v.instanceType === 'NONE') {
    ctx.addIssue({
      code: 'custom',
      path: ['instanceType'],
      message: 'DYNAMIC flags need an instance',
    });
  }
  if (v.instanceType !== undefined && v.instanceType !== 'NONE') {
    if (!v.imageName)
      ctx.addIssue({ code: 'custom', path: ['imageName'], message: 'Required for instances' });
    if (!v.internalPort)
      ctx.addIssue({ code: 'custom', path: ['internalPort'], message: 'Required for instances' });
  }
}

export const ChallengeUpsertDto = ChallengeBase.superRefine((v, ctx) =>
  challengeRules(v, ctx, true),
);
export type ChallengeUpsertDto = z.infer<typeof ChallengeUpsertDto>;

export const ChallengePatchDto = ChallengeBase.partial()
  .strict()
  .superRefine((v, ctx) => challengeRules(v, ctx, false));
export type ChallengePatchDto = z.infer<typeof ChallengePatchDto>;

export const HintUpsertDto = z.object({
  content: z.string().trim().min(1).max(2000),
  cost: z.number().int().min(0).max(2000).default(0),
  order: z.number().int().min(0).max(1000).default(0),
});
export type HintUpsertDto = z.infer<typeof HintUpsertDto>;

export const AdminChallengeStateDto = z.object({
  state: z.enum(['PUBLISHED', 'ARCHIVED', 'DRAFT']),
});
export type AdminChallengeStateDto = z.infer<typeof AdminChallengeStateDto>;

export const ChallengeListQuery = z.object({
  category: z.string().max(64).optional(),
  difficulty: z.enum(DIFFICULTIES).optional(),
  status: z.enum(['solved', 'unsolved']).optional(),
});
export type ChallengeListQuery = z.infer<typeof ChallengeListQuery>;

export const CategoryUpsertDto = z.object({
  slug: Slug,
  name: z.string().trim().min(2).max(40),
  color: z
    .string()
    .regex(/^#[0-9a-fA-F]{6}$/)
    .default('#64748b'),
  order: z.number().int().min(0).max(1000).default(0),
});
export type CategoryUpsertDto = z.infer<typeof CategoryUpsertDto>;

/**
 * Allowed state transitions. Authors move DRAFT → REVIEW (and may pull back REVIEW → DRAFT);
 * admins publish, archive, or send back to DRAFT.
 */
export const CHALLENGE_TRANSITIONS: Record<
  'author' | 'admin',
  Partial<Record<(typeof CHALLENGE_STATES)[number], readonly (typeof CHALLENGE_STATES)[number][]>>
> = {
  author: { DRAFT: ['REVIEW'], REVIEW: ['DRAFT'] },
  admin: {
    DRAFT: ['REVIEW', 'PUBLISHED', 'ARCHIVED'],
    REVIEW: ['DRAFT', 'PUBLISHED', 'ARCHIVED'],
    PUBLISHED: ['ARCHIVED', 'DRAFT'],
    ARCHIVED: ['PUBLISHED', 'DRAFT'],
  },
};

export function canTransition(
  actor: 'author' | 'admin',
  from: (typeof CHALLENGE_STATES)[number],
  to: (typeof CHALLENGE_STATES)[number],
): boolean {
  return CHALLENGE_TRANSITIONS[actor][from]?.includes(to) ?? false;
}
