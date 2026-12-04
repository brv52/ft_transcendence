import { tmpdir } from 'node:os';
import { join } from 'node:path';

/** Environment for tests that boot the Nest app without Vault (SECRETS_SOURCE=env). */
export function testEnv(overrides: Record<string, string> = {}): Record<string, string> {
  const key = (c: string) => c.repeat(48);
  return {
    NODE_ENV: 'test',
    LOG_LEVEL: 'silent',
    SECRETS_SOURCE: 'env',
    RATE_LIMIT_ENABLED: 'false',
    UPLOADS_DIR: join(tmpdir(), `flaghub-test-uploads-${process.pid}`),
    DB_PASSWORD: 'flaghub',
    REDIS_PASSWORD: '',
    JWT_ACCESS_SECRET: key('a'),
    JWT_REFRESH_SECRET: key('r'),
    JWT_MFA_SECRET: key('m'),
    FLAG_HMAC_KEY: key('f'),
    ADMIN_EMAIL: 'admin@flaghub.test',
    ADMIN_USERNAME: 'admin',
    ADMIN_PASSWORD: 'AdminPass123',
    ...overrides,
  };
}
