import { testEnv } from './env';

/** Env for e2e tests: test services from scripts/test-services.sh (overridable in CI). */
export function e2eEnv(overrides: Record<string, string> = {}): Record<string, string> {
  const pgPort = process.env.TEST_PG_PORT ?? '55432';
  const redisPort = process.env.TEST_REDIS_PORT ?? '56379';
  return testEnv({
    DATABASE_HOST: process.env.TEST_PG_HOST ?? '127.0.0.1',
    DATABASE_PORT: pgPort,
    DATABASE_USER: 'flaghub',
    DATABASE_NAME: process.env.TEST_PG_DB ?? 'flaghub',
    DB_PASSWORD: process.env.TEST_PG_PASSWORD ?? 'flaghub',
    REDIS_HOST: process.env.TEST_REDIS_HOST ?? '127.0.0.1',
    REDIS_PORT: redisPort,
    ...overrides,
  });
}

export function e2eDatabaseUrl(): string {
  const e = e2eEnv();
  return `postgresql://${e.DATABASE_USER}:${e.DB_PASSWORD}@${e.DATABASE_HOST}:${e.DATABASE_PORT}/${e.DATABASE_NAME}?schema=public`;
}
