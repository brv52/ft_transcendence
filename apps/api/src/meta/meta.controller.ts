import { Controller, Get, Inject } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import type { PlatformMeta } from '@flaghub/shared';
import { Public } from '../auth/decorators/public.decorator';
import { APP_CONFIG } from '../config/config.module';
import type { AppConfig } from '../config/config.schema';
import { SandboxService } from './sandbox.service';

@ApiTags('meta')
@Controller('meta')
export class MetaController {
  constructor(
    private readonly sandbox: SandboxService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  /** Public platform facts for UI badges (sandbox runtime, attackbox availability). */
  @Public()
  @Get()
  async meta(): Promise<PlatformMeta> {
    return {
      sandbox: await this.sandbox.status(),
      attackbox: { enabled: this.config.ATTACKBOX_ENABLED },
    };
  }
}
