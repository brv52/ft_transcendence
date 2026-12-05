import { Inject, Injectable } from '@nestjs/common';
import { SANDBOX_KEY, SandboxStatus } from '@flaghub/shared';
import type Redis from 'ioredis';
import { REDIS } from '../redis/redis.module';

/**
 * The instance OCI runtime reported by the orchestrator at boot (Redis `orchestrator:sandbox`,
 * §13.6). Always `runc`; gVisor is not used (it breaks setuid privesc and the labs' embedded DNS).
 * Null until the orchestrator has started once.
 */
@Injectable()
export class SandboxService {
  constructor(@Inject(REDIS) private readonly redis: Redis) {}

  async status(): Promise<{ runtime: 'runsc' | 'runc'; degraded: boolean } | null> {
    try {
      const raw = await this.redis.get(SANDBOX_KEY);
      if (!raw) return null;
      const parsed = SandboxStatus.safeParse(JSON.parse(raw));
      return parsed.success
        ? { runtime: parsed.data.runtime, degraded: parsed.data.degraded }
        : null;
    } catch {
      return null;
    }
  }
}
