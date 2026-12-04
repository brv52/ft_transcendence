import {
  type AuthorChallengeView,
  ChallengePatchDto,
  type ChallengeState,
  ChallengeUpsertDto,
  type Difficulty,
  type FlagType,
  type InstanceType,
  type ScoringType,
} from '@flaghub/shared';
import { zodResolver } from '@hookform/resolvers/zod';
import type { Resolver } from 'react-hook-form';
import { z } from 'zod';

/**
 * Editor values: text inputs stay strings ('' = unset); optional numbers default to null (NaN from an
 * emptied number input also means unset). Not NaN by default: NaN !== NaN keeps the form "dirty".
 */
export interface ChallengeFormValues {
  title: string;
  slug: string;
  description: string;
  categoryId: string;
  difficulty: Difficulty;
  scoringType: ScoringType;
  initialValue: number;
  minimumValue: number;
  decay: number;
  flagType: FlagType;
  flag: string;
  flagRegex: string;
  flagPrefix: string;
  instanceType: InstanceType;
  imageName: string;
  internalPort: number | null;
  instanceTtlSec: number | null;
}

export const STATE_LABEL: Record<ChallengeState, string> = {
  DRAFT: 'Draft',
  REVIEW: 'In review',
  PUBLISHED: 'Published',
  ARCHIVED: 'Archived',
};
export const STATE_VARIANT: Record<ChallengeState, 'default' | 'warning' | 'primary' | 'outline'> =
  {
    DRAFT: 'default',
    REVIEW: 'warning',
    PUBLISHED: 'primary',
    ARCHIVED: 'outline',
  };

export function formDefaults(c?: AuthorChallengeView): ChallengeFormValues {
  return {
    title: c?.title ?? '',
    slug: c?.slug ?? '',
    description: c?.description ?? '',
    categoryId: c?.category.id ?? '',
    difficulty: c?.difficulty ?? 'EASY',
    scoringType: c?.scoringType ?? 'DYNAMIC',
    initialValue: c?.initialValue ?? 500,
    minimumValue: c?.minimumValue ?? 100,
    decay: c?.decay ?? 30,
    flagType: c?.flagType ?? 'STATIC',
    flag: '',
    flagRegex: c?.flagRegex ?? '',
    flagPrefix: c?.flagPrefix ?? 'FLAG',
    instanceType: c?.instanceType ?? 'NONE',
    imageName: c?.imageName ?? '',
    internalPort: c?.internalPort ?? null,
    instanceTtlSec: c?.instanceTtlSec ?? null,
  };
}

/**
 * Turns editor values into an API payload: unset fields are dropped, and fields that do not apply
 * to the chosen flag/instance type are not sent (the API rejects or clears them anyway).
 */
export function cleanChallenge(v: ChallengeFormValues): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, val] of Object.entries(v)) {
    // The description may legitimately be empty; every other '' means "unset".
    if (
      (val === '' && k !== 'description') ||
      val === null ||
      (typeof val === 'number' && Number.isNaN(val))
    )
      continue;
    out[k] = typeof val === 'string' && k === 'title' ? val.trim() : val;
  }
  if (v.flagType !== 'STATIC') delete out.flag;
  if (v.flagType !== 'REGEX') delete out.flagRegex;
  if (v.instanceType === 'NONE') {
    delete out.imageName;
    delete out.internalPort;
    delete out.instanceTtlSec;
  }
  return out;
}

/** Validates with the shared create/patch schema after cleaning, so errors match the API's. */
export function challengeResolver(editing: boolean): Resolver<ChallengeFormValues> {
  const schema = z.preprocess(
    (v) => cleanChallenge(v as ChallengeFormValues),
    editing ? ChallengePatchDto : ChallengeUpsertDto,
  );
  return zodResolver(schema) as unknown as Resolver<ChallengeFormValues>;
}

/** Converts a title into a slug suggestion. */
export function slugify(title: string): string {
  return title
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64);
}
