import type Redis from 'ioredis';
import { SandboxService } from './sandbox.service';

const svc = (get: () => Promise<string | null>) => new SandboxService({ get } as unknown as Redis);

describe('SandboxService', () => {
  it('returns the runtime written by the orchestrator', async () => {
    const raw = JSON.stringify({ runtime: 'runsc', degraded: false, checkedAt: 'x' });
    await expect(svc(async () => raw).status()).resolves.toEqual({
      runtime: 'runsc',
      degraded: false,
    });
  });

  it('is null before the orchestrator reported, on garbage, and when Redis fails', async () => {
    await expect(svc(async () => null).status()).resolves.toBeNull();
    await expect(svc(async () => 'nope').status()).resolves.toBeNull();
    await expect(
      svc(async () =>
        JSON.stringify({ runtime: 'kata', degraded: false, checkedAt: 'x' }),
      ).status(),
    ).resolves.toBeNull();
    await expect(
      svc(async () => {
        throw new Error('down');
      }).status(),
    ).resolves.toBeNull();
  });
});
