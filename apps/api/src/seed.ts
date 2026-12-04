import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { Logger } from 'nestjs-pino';
import { APP_CONFIG } from './config/config.module';
import type { AppConfig } from './config/config.schema';
import { databaseUrlFor } from './prisma/database-url';
import { runMigrations } from './prisma/migrations';
import { APP_SECRETS, type AppSecrets } from './secrets/secrets.types';
import { SeedModule } from './seed/seed.module';
import { SeedService } from './seed/seed.service';

/**
 * `node dist/seed.js`: run by the container before the API starts. Loads secrets from Vault,
 * applies pending migrations, then runs the idempotent seed.
 */
async function main(): Promise<void> {
  const app = await NestFactory.createApplicationContext(SeedModule, { bufferLogs: true });
  const logger = app.get(Logger);
  app.useLogger(logger);
  try {
    const url = databaseUrlFor(app.get<AppConfig>(APP_CONFIG), app.get<AppSecrets>(APP_SECRETS));
    logger.log((await runMigrations(url)).trim(), 'Migrations');
    await app.get(SeedService).run();
  } finally {
    await app.close();
  }
}

main().catch((err: unknown) => {
  process.stderr.write(
    `${JSON.stringify({ level: 'fatal', msg: 'Bootstrap failed', err: String(err) })}\n`,
  );
  process.exit(1);
});
