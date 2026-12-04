import {
  type ChallengeFlagCreateDto,
  deployFromLegacy,
  type DeploySpec,
  NO_DEPLOY,
  normalizeDeploy,
  toFlagSpec,
} from '@flaghub/shared';
import type { Prisma } from '@prisma/client';
import { deployColumns, FLAG_ORDER, flagRowData } from '../../src/challenges/challenge-flags';
import { FlagService } from '../../src/challenges/flag.service';
import type { TestApp } from './app';

let n = 0;

export async function category(t: TestApp, slug = 'web') {
  return t.prisma.category.upsert({
    where: { slug },
    create: { slug, name: slug.toUpperCase() },
    update: {},
  });
}

type Base = Partial<
  Omit<Prisma.ChallengeUncheckedCreateInput, 'flags' | 'deploySpec' | 'deployKind' | 'security'>
>;

/** v1 single-flag/single-host fields, translated like the author API does. */
export interface LegacyFields {
  flag?: string;
  scoringType?: 'STATIC' | 'DYNAMIC';
  initialValue?: number;
  minimumValue?: number;
  decay?: number;
  flagType?: 'STATIC' | 'REGEX' | 'DYNAMIC';
  flagRegex?: string | null;
  instanceType?: 'NONE' | 'HTTP' | 'TCP';
  imageName?: string | null;
  internalPort?: number | null;
  instanceTtlSec?: number | null;
}

/** v2 fields: explicit flags and deployment (override the legacy ones). */
export interface V2Fields {
  flags?: ChallengeFlagCreateDto[];
  deploy?: DeploySpec;
}

/**
 * Inserts a challenge directly (PUBLISHED, one STATIC flag "FLAG{test}" named `flag` by default)
 * and returns it with its flags (ordered).
 */
export async function seedChallenge(t: TestApp, data: Base & LegacyFields & V2Fields = {}) {
  const {
    flag = 'FLAG{test}',
    scoringType = 'DYNAMIC',
    initialValue = 500,
    minimumValue = 100,
    decay = 20,
    flagType = 'STATIC',
    flagRegex,
    instanceType = 'NONE',
    imageName,
    internalPort,
    instanceTtlSec,
    flags: v2Flags,
    deploy: v2Deploy,
    readonlyRootfs,
    ...rest
  } = data;
  const flagService = t.app.get(FlagService);
  n += 1;
  const deploy = v2Deploy
    ? normalizeDeploy(v2Deploy)
    : instanceType === 'NONE'
      ? NO_DEPLOY
      : deployFromLegacy({
          instanceType,
          imageName: imageName ?? 'flaghub/chal-test:latest',
          internalPort: internalPort ?? 80,
          instanceTtlSec: instanceTtlSec ?? null,
          readonlyRootfs: readonlyRootfs ?? false,
        });
  const specs = (
    v2Flags ?? [
      {
        name: 'flag',
        type: flagType,
        ...(flagType === 'STATIC' ? { value: flag } : {}),
        ...(flagType === 'REGEX' ? { regex: flagRegex ?? '^FLAG\\{.+\\}$' } : {}),
        ...(flagType === 'DYNAMIC' ? { envVar: 'FLAG' } : {}),
        scoringType,
        initialValue,
        minimumValue: Math.min(minimumValue, initialValue),
        decay,
      },
    ]
  ).map((f, i) => flagRowData(toFlagSpec(f, i), flagService));
  return t.prisma.challenge.create({
    data: {
      slug: `chal-${n}-${Math.random().toString(36).slice(2, 6)}`,
      title: `Challenge ${n}`,
      description: 'Find the flag',
      categoryId: rest.categoryId ?? (await category(t)).id,
      difficulty: 'EASY',
      state: 'PUBLISHED',
      ...deployColumns(deploy),
      ...rest,
      flags: { create: specs },
    },
    include: { flags: { orderBy: FLAG_ORDER } },
  });
}

/** Valid author payload for POST /author/challenges. */
export function challengePayload(categoryId: string, over: Record<string, unknown> = {}) {
  n += 1;
  return {
    title: 'Login Bypass',
    slug: `login-bypass-${n}`,
    description: 'Get in.',
    categoryId,
    difficulty: 'EASY',
    scoringType: 'DYNAMIC',
    initialValue: 500,
    minimumValue: 100,
    decay: 20,
    flagType: 'STATIC',
    flag: 'FLAG{s3cret}',
    instanceType: 'NONE',
    ...over,
  };
}
