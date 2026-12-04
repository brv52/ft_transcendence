import { Module } from '@nestjs/common';
import { CoreModule } from './core.module';
import { PrismaModule } from './prisma/prisma.module';
import { SecretsModule } from './secrets/secrets.module';

@Module({
  imports: [CoreModule, SecretsModule, PrismaModule],
})
export class AppModule {}
