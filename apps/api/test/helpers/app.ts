import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import type Redis from 'ioredis';
import request from 'supertest';
import { AppModule } from '../../src/app.module';
import { setupSwagger } from '../../src/docs/swagger';
import type { AppConfig } from '../../src/config/config.schema';
import { APP_CONFIG } from '../../src/config/config.module';
import { configureApp } from '../../src/app.setup';
import { PrismaService } from '../../src/prisma/prisma.service';
import { REDIS } from '../../src/redis/redis.module';
import { resetDb } from './db';
import { e2eEnv } from './e2e-env';

export interface TestApp {
  app: INestApplication;
  prisma: PrismaService;
  redis: Redis;
  http: () => ReturnType<typeof request>;
  reset: () => Promise<void>;
  close: () => Promise<void>;
}

/** Boots the full AppModule against the e2e Postgres/Redis. */
export async function createTestApp(
  env: Record<string, string> = {},
  opts: { swagger?: Partial<AppConfig> } = {},
): Promise<TestApp> {
  Object.assign(process.env, e2eEnv(env));
  const mod = await Test.createTestingModule({ imports: [AppModule] }).compile();
  const app = mod.createNestApplication({ logger: false });
  configureApp(app);
  if (opts.swagger) setupSwagger(app, { ...app.get<AppConfig>(APP_CONFIG), ...opts.swagger });
  await app.init();
  const prisma = app.get(PrismaService);
  const redis = app.get<Redis>(REDIS);
  return {
    app,
    prisma,
    redis,
    http: () => request(app.getHttpServer()),
    reset: async () => {
      await resetDb(prisma);
      await redis.flushdb();
    },
    close: () => app.close(),
  };
}

export const CSRF = { 'X-Requested-With': 'flaghub' };

/** Extracts the fh_rt cookie value from a supertest response. */
export function refreshCookieFrom(res: { headers: Record<string, unknown> }): string | undefined {
  const raw = res.headers['set-cookie'];
  const list = Array.isArray(raw) ? (raw as string[]) : typeof raw === 'string' ? [raw] : [];
  const c = list.find((x) => x.startsWith('fh_rt='));
  return c ? c.split(';')[0]!.slice('fh_rt='.length) : undefined;
}
