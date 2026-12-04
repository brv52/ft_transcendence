import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { Logger } from 'nestjs-pino';
import { SeedModule } from './seed/seed.module';
import { SeedService } from './seed/seed.service';

/** `node dist/seed.js`: run by the container before the API starts (after migrate deploy). */
async function main(): Promise<void> {
  const app = await NestFactory.createApplicationContext(SeedModule, { bufferLogs: true });
  app.useLogger(app.get(Logger));
  try {
    await app.get(SeedService).run();
  } finally {
    await app.close();
  }
}

main().catch((err: unknown) => {
  process.stderr.write(
    `${JSON.stringify({ level: 'fatal', msg: 'Seed failed', err: String(err) })}\n`,
  );
  process.exit(1);
});
