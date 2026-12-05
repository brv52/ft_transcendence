import { z } from 'zod';

const int = (min: number, max: number) => z.coerce.number().int().min(min).max(max);

export const ConfigSchema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('production'),
    LOG_LEVEL: z
      .enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent'])
      .default('info'),
    PORT: int(1, 65535).default(8080),
    /**
     * Allowed Origin(s) the browser may send for the WebSocket, as a comma-separated list of
     * `scheme://host[:port]`. The platform is reachable under more than one host (e.g. the LAN IP
     * and `localhost`), and the WS Origin must match whichever one the page was served from.
     */
    PUBLIC_ORIGIN: z
      .string()
      .transform((v) =>
        v
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean),
      )
      .pipe(
        z
          .array(
            z
              .string()
              .refine(
                (v) => /^https?:\/\/[^/]+$/.test(v),
                'Origin only: scheme://host[:port], no path',
              ),
          )
          .min(1),
      )
      .default('https://localhost:8443'),
    SECRETS_SOURCE: z.enum(['vault', 'env']).default('vault'),
    VAULT_ADDR: z.string().url().default('https://vault:8200'),
    VAULT_CACERT: z.string().optional(),
    VAULT_ROLE_ID_FILE: z.string().default('/approle/role_id'),
    VAULT_SECRET_ID_FILE: z.string().default('/approle/secret_id'),
    REDIS_HOST: z.string().min(1).default('redis'),
    REDIS_PORT: int(1, 65535).default(6379),
    /** Only with SECRETS_SOURCE=env (dev/test). */
    REDIS_PASSWORD: z.string().default(''),
    TERMINAL_TICKET_SECRET: z.string().default(''),
    TERMINAL_MAX_SESSIONS_PER_BOX: int(1, 32).default(4),
    /** Sliding lifetime of the terminal cookie. */
    TERMINAL_COOKIE_TTL_SEC: int(60, 86_400).default(900),
  })
  .superRefine((c, ctx) => {
    if (c.NODE_ENV === 'production' && c.SECRETS_SOURCE !== 'vault')
      ctx.addIssue({
        code: 'custom',
        path: ['SECRETS_SOURCE'],
        message: 'Must be "vault" in production',
      });
    if (c.SECRETS_SOURCE === 'env' && c.TERMINAL_TICKET_SECRET.length < 32)
      ctx.addIssue({
        code: 'custom',
        path: ['TERMINAL_TICKET_SECRET'],
        message: 'At least 32 characters with SECRETS_SOURCE=env',
      });
  });

export type GatewayConfig = z.infer<typeof ConfigSchema>;

export class ConfigError extends Error {
  constructor(readonly issues: string[]) {
    super(`Invalid configuration:\n  ${issues.join('\n  ')}`);
  }
}

export function loadConfig(env: Record<string, string | undefined> = process.env): GatewayConfig {
  const parsed = ConfigSchema.safeParse(env);
  if (!parsed.success)
    throw new ConfigError(parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`));
  return parsed.data;
}
