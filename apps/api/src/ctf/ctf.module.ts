import { Global, Module } from '@nestjs/common';
import { CtfConfigService } from './ctf-config.service';
import { CtfController } from './ctf.controller';

@Global()
@Module({
  controllers: [CtfController],
  providers: [CtfConfigService],
  exports: [CtfConfigService],
})
export class CtfModule {}
