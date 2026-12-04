import { z } from 'zod';

const bool = z.union([z.boolean(), z.string()]).transform((v, ctx) => {
  if (typeof v === 'boolean') return v;
  const s = v.trim().toLowerCase();
  if (['1', 'true', 'yes', 'on'].includes(s)) return true;
  if (['0', 'false', 'no', 'off', ''].includes(s)) return false;
  ctx.addIssue({ code: 'custom', message: `Expected a boolean, got "${v}"` });
  return z.NEVER;
});

const int = (min: number, max: number) => z.coerce.number().int().min(min).max(max);

const portRange = z
  .string()
  .regex(/^\d+-\d+$/, 'Expected "start-end"')
  .transform((s) => {
    const [a, b] = s.split('-').map(Number) as [number, number];
    return { start: a, end: b };
  })
  .refine((r) => r.start >= 1024 && r.end <= 65535 && r.start <= r.end, 'Invalid port range');

/** Docker-style memory size: 256m, 1g, 512k or bytes. */
const memory = z.string().regex(/^\d+[bkmg]?$/i, 'Expected e.g. 256m');

/**
 * Runtime configuration (non-secret). Secrets come from Vault (or from env in dev/test when
 * SECRETS_SOURCE=env), see SecretsService.
 */
export const ConfigSchema = z
  .object({
    NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),
    LOG_LEVEL: z
      .enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent'])
      .default('info'),
    PORT: int(1, 65535).default(3000),
    CTF_NAME: z.string().min(1).max(80).default('FlagHub CTF'),
    PUBLIC_HOST: z.string().min(1).default('localhost'),
    HTTPS_PORT: int(1, 65535).default(8443),

    DATABASE_HOST: z.string().min(1).default('postgres'),
    DATABASE_PORT: int(1, 65535).default(5432),
    DATABASE_USER: z.string().min(1).default('flaghub'),
    DATABASE_NAME: z.string().min(1).default('flaghub'),
    REDIS_HOST: z.string().min(1).default('redis'),
    REDIS_PORT: int(1, 65535).default(6379),

    SECRETS_SOURCE: z.enum(['vault', 'env']).default('vault'),
    VAULT_ADDR: z.string().url().default('https://vault:8200'),
    VAULT_CACERT: z.string().optional(),
    VAULT_ROLE_ID_FILE: z.string().default('/approle/role_id'),
    VAULT_SECRET_ID_FILE: z.string().default('/approle/secret_id'),

    CHALLENGES_DIR: z.string().default('/challenges'),
    UPLOADS_DIR: z.string().default('/uploads'),
    SEED_DEMO_DATA: bool.default(false),
    RATE_LIMIT_ENABLED: bool.default(true),

    INSTANCE_PORT_RANGE: portRange.default('40000-40199'),
    INSTANCE_DEFAULT_TTL: int(60, 86_400).default(1800),
    INSTANCE_MAX_TTL: int(60, 86_400).default(7200),
    INSTANCE_MAX_PER_TEAM: int(1, 100).default(3),
    INSTANCE_MAX_GLOBAL: int(1, 10_000).default(50),
    INSTANCE_MEMORY: memory.default('256m'),
    INSTANCE_CPUS: z.coerce.number().positive().max(64).default(0.5),
    INSTANCE_PIDS: int(16, 100_000).default(128),
    INSTANCE_BLOCK_EGRESS: bool.default(true),
    /** STARTING longer than this without a worker result → FAILED (§13.1; a lab probes 60 s). */
    INSTANCE_START_TIMEOUT_SEC: int(10, 600).default(120),
    /** Extends are allowed only once this little time is left. */
    INSTANCE_EXTEND_WINDOW_SEC: int(60, 86_400).default(600),
    /** Challenge containers across active instances (a lab counts each host). */
    INSTANCE_MAX_CONTAINERS_GLOBAL: int(1, 10_000).default(60),

    ATTACKBOX_ENABLED: bool.default(true),
    ATTACKBOX_TTL: int(300, 86_400).default(3600),
    ATTACKBOX_MAX_TTL: int(300, 86_400).default(14_400),
    ATTACKBOX_IDLE_TIMEOUT: int(60, 86_400).default(1800),
    ATTACKBOX_MAX_GLOBAL: int(1, 1000).default(20),
    /** STARTING attackbox without a result after this → FAILED. */
    ATTACKBOX_START_TIMEOUT_SEC: int(10, 600).default(90),
    CHECKER_TIMEOUT: int(10, 3600).default(300),
  })
  .superRefine((c, ctx) => {
    if (c.INSTANCE_DEFAULT_TTL > c.INSTANCE_MAX_TTL) {
      ctx.addIssue({
        code: 'custom',
        path: ['INSTANCE_DEFAULT_TTL'],
        message: 'Must be ≤ INSTANCE_MAX_TTL',
      });
    }
    if (c.ATTACKBOX_TTL > c.ATTACKBOX_MAX_TTL) {
      ctx.addIssue({
        code: 'custom',
        path: ['ATTACKBOX_TTL'],
        message: 'Must be ≤ ATTACKBOX_MAX_TTL',
      });
    }
    if (c.NODE_ENV === 'production' && c.SECRETS_SOURCE !== 'vault') {
      ctx.addIssue({
        code: 'custom',
        path: ['SECRETS_SOURCE'],
        message: 'Must be "vault" in production',
      });
    }
  });

export type AppConfig = z.infer<typeof ConfigSchema>;

export class ConfigError extends Error {
  constructor(public readonly issues: string[]) {
    super(`Invalid configuration:\n  - ${issues.join('\n  - ')}`);
    this.name = 'ConfigError';
  }
}

/** Parses process.env-like input. Empty strings are treated as unset so defaults apply. */
export function loadConfig(env: Record<string, string | undefined>): AppConfig {
  const cleaned = Object.fromEntries(
    Object.entries(env).filter(([, v]) => v !== undefined && v !== ''),
  );
  const r = ConfigSchema.safeParse(cleaned);
  if (!r.success) {
    throw new ConfigError(
      r.error.issues.map((i) => `${i.path.join('.') || '(root)'}: ${i.message}`),
    );
  }
  return r.data;
}
