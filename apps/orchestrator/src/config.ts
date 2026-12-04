import { z } from 'zod';

const bool = z
  .union([z.boolean(), z.enum(['true', 'false', '1', '0'])])
  .transform((v) => v === true || v === 'true' || v === '1');
const int = (min: number, max: number) => z.coerce.number().int().min(min).max(max);

const portRange = z
  .string()
  .regex(/^\d{1,5}-\d{1,5}$/, 'Expected "<from>-<to>"')
  .transform((v) => v.split('-').map(Number) as [number, number])
  .refine(
    ([from, to]) => from >= 1024 && to <= 65535 && from <= to,
    'Range must be within 1024-65535, from ≤ to',
  );

export const ConfigSchema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('production'),
    LOG_LEVEL: z
      .enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent'])
      .default('info'),
    SECRETS_SOURCE: z.enum(['vault', 'env']).default('vault'),
    VAULT_ADDR: z.string().url().default('https://vault:8200'),
    VAULT_CACERT: z.string().optional(),
    VAULT_ROLE_ID_FILE: z.string().default('/approle/role_id'),
    VAULT_SECRET_ID_FILE: z.string().default('/approle/secret_id'),
    REDIS_HOST: z.string().min(1).default('redis'),
    REDIS_PORT: int(1, 65535).default(6379),
    /** Only with SECRETS_SOURCE=env (dev/test). */
    REDIS_PASSWORD: z.string().default(''),
    /** tcp://docker-proxy:2375 in production: the orchestrator never mounts the socket itself. */
    DOCKER_HOST: z.string().default('tcp://docker-proxy:2375'),
    INSTANCE_PORT_RANGE: portRange.default('40000-40199'),
    INSTANCE_BLOCK_EGRESS: bool.default(true),
    /** Where published instance ports are reachable from the orchestrator (readiness probe). */
    PROBE_HOST: z.string().min(1).default('host.docker.internal'),
    READY_TIMEOUT_MS: int(1000, 120_000).default(20_000),
    REAPER_INTERVAL_MS: int(1000, 600_000).default(30_000),
    RECONCILE_INTERVAL_MS: int(5000, 3_600_000).default(300_000),
    WORKER_CONCURRENCY: int(1, 50).default(5),
    HEALTH_PORT: int(1, 65535).default(8081),
  })
  .superRefine((c, ctx) => {
    if (c.NODE_ENV === 'production' && c.SECRETS_SOURCE !== 'vault') {
      ctx.addIssue({
        code: 'custom',
        path: ['SECRETS_SOURCE'],
        message: 'Must be "vault" in production',
      });
    }
  });

export type OrchestratorConfig = z.infer<typeof ConfigSchema>;

export class ConfigError extends Error {
  constructor(readonly issues: string[]) {
    super(`Invalid configuration:\n  ${issues.join('\n  ')}`);
  }
}

export function loadConfig(
  env: Record<string, string | undefined> = process.env,
): OrchestratorConfig {
  const parsed = ConfigSchema.safeParse(env);
  if (!parsed.success) {
    throw new ConfigError(parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`));
  }
  return parsed.data;
}

/** All ports of the configured range, ascending. */
export function portsOf([from, to]: [number, number]): number[] {
  return Array.from({ length: to - from + 1 }, (_, i) => from + i);
}
