import { Module } from '@nestjs/common';
import { APP_FILTER, APP_PIPE } from '@nestjs/core';
import { ZodValidationPipe } from 'nestjs-zod';
import { AllExceptionsFilter } from './common/errors/all-exceptions.filter';
import { LoggerModule } from './common/logger.module';
import { ConfigModule } from './config/config.module';
import { HealthModule } from './health/health.module';

/** Cross-cutting infrastructure with no external dependencies (config, logs, health, errors). */
@Module({
  imports: [ConfigModule, LoggerModule, HealthModule],
  providers: [
    { provide: APP_PIPE, useClass: ZodValidationPipe },
    { provide: APP_FILTER, useClass: AllExceptionsFilter },
  ],
})
export class CoreModule {}
