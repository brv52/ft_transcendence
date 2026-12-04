import { Global, Module } from '@nestjs/common';
import { MetaController } from './meta.controller';
import { SandboxService } from './sandbox.service';

@Global()
@Module({
  controllers: [MetaController],
  providers: [SandboxService],
  exports: [SandboxService],
})
export class MetaModule {}
