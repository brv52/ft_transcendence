import { Module } from '@nestjs/common';
import { PasswordService } from '../auth/password.service';
import { AuditModule } from '../audit/audit.module';
import { ChallengeImportService } from '../challenges/challenge-import.service';
import { FlagService } from '../challenges/flag.service';
import { CoreModule } from '../core.module';
import { FileStorageModule } from '../files/file-storage.module';
import { PrismaModule } from '../prisma/prisma.module';
import { SecretsModule } from '../secrets/secrets.module';
import { SeedService } from './seed.service';

/** Minimal context for the seed entrypoint (no HTTP, no Redis). */
@Module({
  imports: [CoreModule, SecretsModule, PrismaModule, AuditModule, FileStorageModule],
  providers: [SeedService, PasswordService, ChallengeImportService, FlagService],
  exports: [SeedService],
})
export class SeedModule {}
