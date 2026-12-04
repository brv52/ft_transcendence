import { z } from 'zod';
import { DIFFICULTIES } from '../constants/enums';
import { CHALLENGE } from '../constants/limits';
import { FlagPrefix, isValidRegex, Slug } from './challenges';
import { DeploySpec, deployFromLegacy, normalizeDeploy, type NormalizedDeploy } from './deploy';
import {
  DEFAULT_FLAG_NAME,
  FlagEnvVar,
  FlagLabel,
  FlagName,
  flagSetIssues,
  toFlagSpec,
  type FlagSpec,
} from './flags';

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

/** `challenges/<slug>/challenge.yml` schema 1 (§16.1), still accepted. */
export const ChallengeManifest = z
  .object({
    schema: z.literal(1).optional(),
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

const Hints = z
  .array(
    z
      .object({
        content: z.string().trim().min(1).max(2000),
        cost: z.number().int().min(0).max(2000).default(0),
      })
      .strict(),
  )
  .max(10)
  .default([]);

const ManifestFlag = z
  .object({
    name: FlagName,
    label: FlagLabel.optional(),
    type: z.enum(['STATIC', 'REGEX', 'DYNAMIC']),
    value: z.string().min(1).max(256).optional(),
    regex: z.string().min(1).max(256).refine(isValidRegex, 'Invalid regular expression').optional(),
    env: FlagEnvVar.optional(),
    scoring: Scoring.default({ type: 'DYNAMIC', initial: 500, minimum: 100, decay: 20 }),
  })
  .strict()
  .superRefine((f, ctx) => {
    const add = (path: string, message: string) =>
      ctx.addIssue({ code: 'custom', path: [path], message });
    if (f.type === 'STATIC' && !f.value) add('value', 'Required for STATIC flags');
    if (f.type !== 'STATIC' && f.value) add('value', 'Only for STATIC flags');
    if (f.type === 'REGEX' && !f.regex) add('regex', 'Required for REGEX flags');
    if (f.type !== 'REGEX' && f.regex) add('regex', 'Only for REGEX flags');
    if (f.type === 'DYNAMIC' && !f.env) add('env', 'Required for DYNAMIC flags');
    if (f.type !== 'DYNAMIC' && f.env) add('env', 'Only for DYNAMIC flags');
    if ((f.scoring.minimum ?? f.scoring.initial) > f.scoring.initial)
      ctx.addIssue({ code: 'custom', path: ['scoring', 'minimum'], message: 'Must be ≤ initial' });
  });

/** `challenges/<slug>/challenge.yml` schema 2: several flags and a `deploy` block (§16.1). */
export const ChallengeManifestV2 = z
  .object({
    schema: z.literal(2),
    slug: Slug,
    title: z.string().trim().min(3).max(120),
    category: z.string().min(1).max(64),
    difficulty: z.enum(DIFFICULTIES),
    author: z.string().min(1).max(32).optional(),
    description: z.string().max(CHALLENGE.descriptionMax),
    flagPrefix: FlagPrefix.optional(),
    flags: z.array(ManifestFlag).min(1).max(CHALLENGE.maxFlags),
    deploy: DeploySpec.default({ kind: 'none' }),
    files: z.array(ManifestFilePath).max(10).default([]),
    hints: Hints,
    checker: ManifestFilePath.optional(),
    state: z.enum(['DRAFT', 'REVIEW', 'PUBLISHED', 'ARCHIVED']).default('DRAFT'),
  })
  .strict()
  .superRefine((m, ctx) => {
    const flags = m.flags.map((f) => ({ name: f.name, type: f.type, envVar: f.env }));
    for (const i of flagSetIssues(flags, m.deploy.kind !== 'none')) {
      ctx.addIssue({ code: 'custom', path: ['flags', ...i.path], message: i.message });
    }
    if (new Set(m.files).size !== m.files.length) {
      ctx.addIssue({ code: 'custom', path: ['files'], message: 'Duplicate file' });
    }
  });
export type ChallengeManifestV2 = z.infer<typeof ChallengeManifestV2>;

/** What the importer stores, whichever schema the manifest used. */
export interface NormalizedManifest {
  schema: 1 | 2;
  slug: string;
  title: string;
  category: string;
  difficulty: ChallengeManifest['difficulty'];
  author?: string;
  description: string;
  flagPrefix: string;
  flags: FlagSpec[];
  deploy: NormalizedDeploy;
  files: string[];
  hints: { content: string; cost: number }[];
  checker: string | null;
  state: ChallengeManifest['state'];
}

/**
 * Validates a parsed YAML document as schema 1 or 2 (`schema: 2` selects v2) and normalizes it.
 * v1: `flag` becomes one flag named `flag` (env FLAG when dynamic), `instance` a single
 * deployment with one host `main`.
 */
export function parseChallengeManifest(
  raw: unknown,
): { success: true; data: NormalizedManifest } | { success: false; error: z.ZodError } {
  const v2 = typeof raw === 'object' && raw !== null && (raw as { schema?: unknown }).schema === 2;
  if (v2) {
    const r = ChallengeManifestV2.safeParse(raw);
    if (!r.success) return r;
    const m = r.data;
    return {
      success: true,
      data: {
        schema: 2,
        slug: m.slug,
        title: m.title,
        category: m.category,
        difficulty: m.difficulty,
        author: m.author,
        description: m.description,
        flagPrefix: m.flagPrefix ?? 'FLAG',
        flags: m.flags.map((f, i) =>
          toFlagSpec(
            {
              name: f.name,
              label: f.label,
              type: f.type,
              value: f.value,
              regex: f.regex,
              envVar: f.env,
              scoringType: f.scoring.type,
              initialValue: f.scoring.initial,
              minimumValue: f.scoring.minimum ?? f.scoring.initial,
              decay: f.scoring.decay,
            },
            i,
          ),
        ),
        deploy: normalizeDeploy(m.deploy),
        files: m.files,
        hints: m.hints,
        checker: m.checker ?? null,
        state: m.state,
      },
    };
  }
  const r = ChallengeManifest.safeParse(raw);
  if (!r.success) return r;
  const m = r.data;
  const flag = m.flag;
  return {
    success: true,
    data: {
      schema: 1,
      slug: m.slug,
      title: m.title,
      category: m.category,
      difficulty: m.difficulty,
      author: m.author,
      description: m.description,
      flagPrefix: flag.prefix ?? 'FLAG',
      flags: [
        toFlagSpec(
          {
            name: DEFAULT_FLAG_NAME,
            label: 'Flag',
            type: flag.type,
            value: flag.type === 'STATIC' ? flag.value : undefined,
            regex: flag.type === 'REGEX' ? flag.regex : undefined,
            envVar: flag.type === 'DYNAMIC' ? 'FLAG' : undefined,
            scoringType: m.scoring.type,
            initialValue: m.scoring.initial,
            minimumValue: m.scoring.minimum ?? m.scoring.initial,
            decay: m.scoring.decay,
          },
          0,
        ),
      ],
      deploy: deployFromLegacy({
        instanceType: m.instance.type,
        imageName: m.instance.type === 'NONE' ? null : challengeImageName(m.slug),
        internalPort: m.instance.port ?? null,
        instanceTtlSec: m.instance.ttl ?? null,
        readonlyRootfs: m.instance.readonlyRootfs,
      }),
      files: m.files,
      hints: m.hints,
      checker: null,
      state: m.state,
    },
  };
}

/** Image naming convention shared by the importer and the `./flaghub` build step. */
export const challengeImageName = (slug: string) => `flaghub/chal-${slug}:latest`;
/** Lab host images: `challenges/<slug>/hosts/<host>/Dockerfile`. */
export const hostImageName = (slug: string, host: string) => `flaghub/chal-${slug}-${host}:latest`;
