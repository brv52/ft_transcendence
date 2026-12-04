import { createHmac } from 'node:crypto';
import type { AppSecrets } from './secrets.types';
import { type VaultClient, VaultError } from '@flaghub/vault';

const MIN_KEY_LENGTH = 32;

function required(source: Record<string, string | undefined>, key: string, label: string): string {
  const v = source[key];
  if (!v) throw new VaultError(`Missing secret ${label}`);
  return v;
}

function strongKey(value: string, label: string): string {
  if (value.length < MIN_KEY_LENGTH)
    throw new VaultError(`Secret ${label} must be at least ${MIN_KEY_LENGTH} characters`);
  return value;
}

/** Loads every secret the API needs from Vault KV v2 (secret/flaghub/*). */
export async function loadSecretsFromVault(client: VaultClient): Promise<AppSecrets> {
  const [db, redis, jwt, flags, bootstrap, terminal] = await Promise.all(
    ['db', 'redis', 'jwt', 'flags', 'bootstrap', 'terminal'].map((p) =>
      client.kvGet(`flaghub/${p}`),
    ),
  );
  return {
    dbPassword: required(db!, 'password', 'flaghub/db.password'),
    redisPassword: required(redis!, 'password', 'flaghub/redis.password'),
    jwtAccessSecret: strongKey(
      required(jwt!, 'access_secret', 'flaghub/jwt.access_secret'),
      'jwt.access_secret',
    ),
    jwtRefreshSecret: strongKey(
      required(jwt!, 'refresh_secret', 'flaghub/jwt.refresh_secret'),
      'jwt.refresh_secret',
    ),
    jwtMfaSecret: strongKey(
      required(jwt!, 'mfa_secret', 'flaghub/jwt.mfa_secret'),
      'jwt.mfa_secret',
    ),
    flagHmacKey: strongKey(
      required(flags!, 'hmac_key', 'flaghub/flags.hmac_key'),
      'flags.hmac_key',
    ),
    terminalTicketSecret: strongKey(
      required(terminal!, 'ticket_secret', 'flaghub/terminal.ticket_secret'),
      'terminal.ticket_secret',
    ),
    bootstrap: {
      adminEmail: required(bootstrap!, 'admin_email', 'flaghub/bootstrap.admin_email'),
      adminUsername: required(bootstrap!, 'admin_username', 'flaghub/bootstrap.admin_username'),
      adminPassword: required(bootstrap!, 'admin_password', 'flaghub/bootstrap.admin_password'),
    },
  };
}

/** Development/test only: secrets from environment variables (refused in production by config). */
export function loadSecretsFromEnv(env: Record<string, string | undefined>): AppSecrets {
  const jwtAccess = strongKey(
    required(env, 'JWT_ACCESS_SECRET', 'JWT_ACCESS_SECRET'),
    'JWT_ACCESS_SECRET',
  );
  return {
    dbPassword: required(env, 'DB_PASSWORD', 'DB_PASSWORD'),
    redisPassword: env.REDIS_PASSWORD ?? '',
    jwtAccessSecret: strongKey(
      required(env, 'JWT_ACCESS_SECRET', 'JWT_ACCESS_SECRET'),
      'JWT_ACCESS_SECRET',
    ),
    jwtRefreshSecret: strongKey(
      required(env, 'JWT_REFRESH_SECRET', 'JWT_REFRESH_SECRET'),
      'JWT_REFRESH_SECRET',
    ),
    jwtMfaSecret: strongKey(required(env, 'JWT_MFA_SECRET', 'JWT_MFA_SECRET'), 'JWT_MFA_SECRET'),
    flagHmacKey: strongKey(required(env, 'FLAG_HMAC_KEY', 'FLAG_HMAC_KEY'), 'FLAG_HMAC_KEY'),
    // Optional outside Vault: derived from the access secret (a separate key all the same).
    terminalTicketSecret: env.TERMINAL_TICKET_SECRET
      ? strongKey(env.TERMINAL_TICKET_SECRET, 'TERMINAL_TICKET_SECRET')
      : createHmac('sha256', jwtAccess).update('flaghub:terminal-ticket').digest('hex'),
    bootstrap: {
      adminEmail: env.ADMIN_EMAIL ?? 'admin@flaghub.local',
      adminUsername: env.ADMIN_USERNAME ?? 'admin',
      adminPassword: required(env, 'ADMIN_PASSWORD', 'ADMIN_PASSWORD'),
    },
  };
}
