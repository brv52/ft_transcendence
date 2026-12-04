import type { Prisma } from '@prisma/client';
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

/** Inserts a challenge directly (PUBLISHED, STATIC flag "FLAG{test}" by default). */
export async function seedChallenge(
  t: TestApp,
  data: Partial<Prisma.ChallengeUncheckedCreateInput> & { flag?: string } = {},
) {
  const { flag = 'FLAG{test}', ...rest } = data;
  const flags = t.app.get(FlagService);
  n += 1;
  return t.prisma.challenge.create({
    data: {
      slug: `chal-${n}-${Math.random().toString(36).slice(2, 6)}`,
      title: `Challenge ${n}`,
      description: 'Find the flag',
      categoryId: rest.categoryId ?? (await category(t)).id,
      difficulty: 'EASY',
      state: 'PUBLISHED',
      scoringType: 'DYNAMIC',
      initialValue: 500,
      minimumValue: 100,
      decay: 20,
      flagType: 'STATIC',
      flagHash: (rest.flagType ?? 'STATIC') === 'STATIC' ? flags.hashStatic(flag) : null,
      ...rest,
    },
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
