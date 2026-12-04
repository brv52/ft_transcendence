import { Module } from '@nestjs/common';
import { PasswordService } from '../auth/password.service';
import { CoreModule } from '../core.module';
import { PrismaModule } from '../prisma/prisma.module';
import { SecretsModule } from '../secrets/secrets.module';
import { SeedService } from './seed.service';

/** Minimal context for the seed entrypoint (no HTTP, no Redis). */
@Module({
  imports: [CoreModule, SecretsModule, PrismaModule],
  providers: [SeedService, PasswordService],
  exports: [SeedService],
})
export class SeedModule {}
