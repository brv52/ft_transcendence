import {
  Inject,
  Injectable,
  type OnModuleDestroy,
  type OnModuleInit,
  Optional,
} from '@nestjs/common';
import { PrismaClient } from '@prisma/client';
import { APP_CONFIG } from '../config/config.module';
import type { AppConfig } from '../config/config.schema';
import { HealthService } from '../health/health.service';
import { APP_SECRETS, type AppSecrets } from '../secrets/secrets.types';
import { buildDatabaseUrl } from './database-url';

@Injectable()
export class PrismaService extends PrismaClient implements OnModuleInit, OnModuleDestroy {
  constructor(
    @Inject(APP_CONFIG) config: AppConfig,
    @Inject(APP_SECRETS) secrets: AppSecrets,
    @Optional() private readonly health?: HealthService,
  ) {
    super({
      datasources: {
        db: {
          url: buildDatabaseUrl({
            host: config.DATABASE_HOST,
            port: config.DATABASE_PORT,
            user: config.DATABASE_USER,
            database: config.DATABASE_NAME,
            password: secrets.dbPassword,
            connectionLimit: 20,
          }),
        },
      },
      errorFormat: 'minimal',
    });
  }

  async onModuleInit(): Promise<void> {
    await this.$connect();
    this.health?.register('database', async () => {
      await this.$queryRaw`SELECT 1`;
    });
  }

  async onModuleDestroy(): Promise<void> {
    await this.$disconnect();
  }
}
