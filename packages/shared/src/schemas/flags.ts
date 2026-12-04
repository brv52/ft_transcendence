import { z } from 'zod';
import { FLAG_TYPES, SCORING_TYPES, type FlagType, type ScoringType } from '../constants/enums';
import { CHALLENGE } from '../constants/limits';
import { isValidRegex } from './challenges';

/**
 * Per-flag configuration (§8 ChallengeFlag, §12.2). A challenge has 1–5 flags with unique names;
 * dynamic flags are injected into the deployment under their `envVar`.
 */

export const FlagName = z
  .string()
  .regex(/^[a-z][a-z0-9_]{0,31}$/, 'Lowercase letters, digits and "_", starting with a letter');
export const FlagEnvVar = z
  .string()
  .regex(/^FLAG(_[A-Z0-9]+)?$/, 'FLAG or FLAG_<NAME> (uppercase letters and digits)');
export const FlagLabel = z.string().trim().min(1).max(64);

/** The name used for v1 single-flag challenges (and its v1 dynamic derivation). */
export const DEFAULT_FLAG_NAME = 'flag';

/** "user" → "User", "admin_root" → "Admin root". */
export function defaultFlagLabel(name: string): string {
  const words = name.replace(/_/g, ' ');
  return words.charAt(0).toUpperCase() + words.slice(1);
}

/** Default env var for a dynamic flag: `flag` → FLAG, `user` → FLAG_USER. */
export const defaultEnvVar = (name: string) =>
  name === DEFAULT_FLAG_NAME ? 'FLAG' : `FLAG_${name.toUpperCase()}`;

const FlagFields = z.object({
  name: FlagName,
  label: FlagLabel.optional(),
  order: z.number().int().min(0).max(100).optional(),
  type: z.enum(FLAG_TYPES),
  /** STATIC only: hashed immediately, never returned. */
  value: z.string().min(1).max(256).optional(),
  /** REGEX only (RE2 syntax; the API re-validates with RE2). */
  regex: z.string().min(1).max(256).optional(),
  /** DYNAMIC only. */
  envVar: FlagEnvVar.optional(),
  scoringType: z.enum(SCORING_TYPES).default('DYNAMIC'),
  initialValue: z.number().int().min(10).max(2000).default(500),
  minimumValue: z.number().int().min(1).max(2000).default(100),
  decay: z.number().int().min(1).max(1000).default(20),
});

type FlagShape = Partial<z.infer<typeof FlagFields>>;

/** Rules on one flag; `requireValue` is false on PATCH (a STATIC value is write-only). */
export function flagRules(v: FlagShape, ctx: z.RefinementCtx, requireValue: boolean): void {
  const add = (path: string, message: string) =>
    ctx.addIssue({ code: 'custom', path: [path], message });
  if (
    v.minimumValue !== undefined &&
    v.initialValue !== undefined &&
    v.scoringType !== 'STATIC' &&
    v.minimumValue > v.initialValue
  )
    add('minimumValue', 'Must be ≤ initialValue');
  if (v.type === undefined) return;
  if (v.type === 'STATIC' && requireValue && !v.value) add('value', 'Required for STATIC flags');
  if (v.type !== 'STATIC' && v.value !== undefined) add('value', 'Only for STATIC flags');
  if (v.type === 'REGEX') {
    if (!v.regex) {
      if (requireValue) add('regex', 'Required for REGEX flags');
    } else if (!isValidRegex(v.regex)) add('regex', 'Invalid regular expression');
  } else if (v.regex !== undefined) add('regex', 'Only for REGEX flags');
  if (v.type === 'DYNAMIC') {
    if (!v.envVar && requireValue) add('envVar', 'Required for DYNAMIC flags');
  } else if (v.envVar !== undefined) add('envVar', 'Only for DYNAMIC flags');
}

/** POST /author/challenges/:id/flags */
export const ChallengeFlagCreateDto = FlagFields.strict().superRefine((v, ctx) =>
  flagRules(v, ctx, true),
);
export type ChallengeFlagCreateDto = z.input<typeof ChallengeFlagCreateDto>;

/** PATCH /author/challenges/:id/flags/:flagId (the merged result is validated again server side). */
export const ChallengeFlagPatchDto = FlagFields.omit({
  scoringType: true,
  initialValue: true,
  minimumValue: true,
  decay: true,
})
  .extend({
    scoringType: z.enum(SCORING_TYPES).optional(),
    initialValue: z.number().int().min(10).max(2000).optional(),
    minimumValue: z.number().int().min(1).max(2000).optional(),
    decay: z.number().int().min(1).max(1000).optional(),
  })
  .partial()
  .strict()
  .superRefine((v, ctx) => flagRules(v, ctx, false));
export type ChallengeFlagPatchDto = z.infer<typeof ChallengeFlagPatchDto>;

/** A flag ready to be stored (labels and order filled in). */
export interface FlagSpec {
  name: string;
  label: string;
  order: number;
  type: FlagType;
  value?: string;
  regex?: string;
  envVar?: string;
  scoringType: ScoringType;
  initialValue: number;
  minimumValue: number;
  decay: number;
}

/** Cross-flag rules: count, unique names and env vars, dynamic flags need a deployment. */
export function flagSetIssues(
  flags: readonly Pick<FlagSpec, 'name' | 'type' | 'envVar'>[],
  hasDeployment: boolean,
): { path: (string | number)[]; message: string }[] {
  const issues: { path: (string | number)[]; message: string }[] = [];
  if (flags.length < 1 || flags.length > CHALLENGE.maxFlags)
    issues.push({ path: [], message: `A challenge has 1–${CHALLENGE.maxFlags} flags` });
  flags.forEach((f, i) => {
    if (flags.findIndex((g) => g.name === f.name) !== i)
      issues.push({ path: [i, 'name'], message: 'Duplicate flag name' });
    if (f.envVar && flags.findIndex((g) => g.envVar === f.envVar) !== i)
      issues.push({ path: [i, 'envVar'], message: 'Duplicate environment variable' });
    if (f.type === 'DYNAMIC' && !hasDeployment)
      issues.push({ path: [i, 'type'], message: 'DYNAMIC flags need a deployment' });
  });
  return issues;
}

/** Fills label/order/scoring defaults; STATIC scoring pins the minimum to the initial value. */
export function toFlagSpec(f: z.input<typeof FlagFields>, index: number): FlagSpec {
  const parsed = FlagFields.parse(f);
  return {
    name: parsed.name,
    label: parsed.label ?? defaultFlagLabel(parsed.name),
    order: parsed.order ?? index,
    type: parsed.type,
    ...(parsed.type === 'STATIC' && parsed.value ? { value: parsed.value } : {}),
    ...(parsed.type === 'REGEX' && parsed.regex ? { regex: parsed.regex } : {}),
    ...(parsed.type === 'DYNAMIC' ? { envVar: parsed.envVar ?? defaultEnvVar(parsed.name) } : {}),
    scoringType: parsed.scoringType,
    initialValue: parsed.initialValue,
    minimumValue:
      parsed.scoringType === 'STATIC'
        ? parsed.initialValue
        : Math.min(parsed.minimumValue, parsed.initialValue),
    decay: parsed.decay,
  };
}
