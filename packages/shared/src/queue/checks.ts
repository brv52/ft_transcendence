import { z } from 'zod';
import { CHALLENGE } from '../constants/limits';
import { NormalizedDeploy } from '../schemas/deploy';
import { FlagEnv } from './instances';

/** Solvability checks run one at a time on their own queue (§13.9). */
export const CHECKS_QUEUE = 'checks';

/**
 * The virtual system team of the checker: dynamic flags are derived for it, but it has no DB
 * row, so it never appears on scoreboards or team lists.
 */
export const CHECKER_TEAM_ID = '00000000-0000-4000-8000-0000000c4ec0';

export const CheckJob = z
  .object({
    kind: z.literal('check'),
    checkId: z.string().uuid(),
    challengeId: z.string().uuid(),
    slug: z.string().regex(/^[a-z0-9-]{3,64}$/),
    deploy: NormalizedDeploy.refine((d) => d.kind !== 'none' && d.hosts.length > 0, {
      message: 'A check needs a deployment',
    }),
    env: FlagEnv,
    /**
     * Informational only: the API decides PASSED/FAILED by validating the solver's output against
     * every flag (static flags exist only as hashes, so they never leave the API).
     */
    expected: z.record(z.string(), z.string().max(4096)).default({}),
    /** solve.py, base64. */
    solver: z
      .string()
      .min(1)
      .max(Math.ceil(CHALLENGE.maxSolverBytes / 3) * 4),
    timeoutSec: z.number().int().min(10).max(3600),
  })
  .strict();
export type CheckJob = z.input<typeof CheckJob>;

export type CheckJobResult = {
  ok: true;
  kind: 'check';
  checkId: string;
  status: 'PASSED' | 'FAILED' | 'ERROR';
  exitCode: number | null;
  output: string;
  durationMs: number;
};

export const checkJobId = (checkId: string) => `check-${checkId}`;
