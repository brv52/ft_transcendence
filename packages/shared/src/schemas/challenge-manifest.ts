import { z } from 'zod';
import { DIFFICULTIES } from '../constants/enums';
import { CHALLENGE } from '../constants/limits';
import { FlagPrefix, isValidRegex, Slug } from './challenges';

/** Relative path inside the challenge directory: no absolute paths, no `..`, no SOLUTION.md. */
export const ManifestFilePath = z
  .string()
  .min(1)
  .max(200)
  .refine(
    (p) =>
      !p.startsWith('/') && !p.includes('\\') && !p.split('/').some((s) => s === '..' || s === ''),
    {
      message: 'Must be a relative path inside the challenge directory',
    },
  )
  .refine((p) => !/(^|\/)solution\.md$/i.test(p), { message: 'SOLUTION.md is never imported' });

const Scoring = z
  .object({
    type: z.enum(['STATIC', 'DYNAMIC']).default('DYNAMIC'),
    initial: z.number().int().min(10).max(2000),
    minimum: z.number().int().min(1).max(2000).optional(),
    decay: z.number().int().min(1).max(1000).default(20),
  })
  .strict();

const Flag = z.discriminatedUnion('type', [
  z
    .object({
      type: z.literal('STATIC'),
      value: z.string().min(1).max(256),
      prefix: FlagPrefix.optional(),
    })
    .strict(),
  z
    .object({
      type: z.literal('REGEX'),
      regex: z.string().min(1).max(256).refine(isValidRegex, 'Invalid regular expression'),
      prefix: FlagPrefix.optional(),
    })
    .strict(),
  z.object({ type: z.literal('DYNAMIC'), prefix: FlagPrefix.optional() }).strict(),
]);

const Instance = z
  .object({
    type: z.enum(['NONE', 'HTTP', 'TCP']).default('NONE'),
    port: z.number().int().min(1).max(65535).optional(),
    ttl: z
      .number()
      .int()
      .min(CHALLENGE.minInstanceTtlSec)
      .max(CHALLENGE.maxInstanceTtlSec)
      .optional(),
    readonlyRootfs: z.boolean().default(false),
  })
  .strict();

/** `challenges/<slug>/challenge.yml` (§16.1). */
export const ChallengeManifest = z
  .object({
    slug: Slug,
    title: z.string().trim().min(3).max(120),
    category: z.string().min(1).max(64),
    difficulty: z.enum(DIFFICULTIES),
    author: z.string().min(1).max(32).optional(),
    description: z.string().max(CHALLENGE.descriptionMax),
    scoring: Scoring,
    flag: Flag,
    instance: Instance.default({ type: 'NONE', readonlyRootfs: false }),
    files: z.array(ManifestFilePath).max(10).default([]),
    hints: z
      .array(
        z
          .object({
            content: z.string().trim().min(1).max(2000),
            cost: z.number().int().min(0).max(2000).default(0),
          })
          .strict(),
      )
      .max(10)
      .default([]),
    state: z.enum(['DRAFT', 'REVIEW', 'PUBLISHED', 'ARCHIVED']).default('DRAFT'),
  })
  .strict()
  .superRefine((m, ctx) => {
    const minimum = m.scoring.minimum ?? m.scoring.initial;
    if (minimum > m.scoring.initial) {
      ctx.addIssue({ code: 'custom', path: ['scoring', 'minimum'], message: 'Must be ≤ initial' });
    }
    if (m.flag.type === 'DYNAMIC' && m.instance.type === 'NONE') {
      ctx.addIssue({
        code: 'custom',
        path: ['flag', 'type'],
        message: 'DYNAMIC flags need an instance',
      });
    }
    if (m.instance.type !== 'NONE' && !m.instance.port) {
      ctx.addIssue({
        code: 'custom',
        path: ['instance', 'port'],
        message: 'Required for instances',
      });
    }
    if (new Set(m.files).size !== m.files.length) {
      ctx.addIssue({ code: 'custom', path: ['files'], message: 'Duplicate file' });
    }
  });
export type ChallengeManifest = z.infer<typeof ChallengeManifest>;

/** Image naming convention shared by the importer and the `./flaghub` build step. */
export const challengeImageName = (slug: string) => `flaghub/chal-${slug}:latest`;
