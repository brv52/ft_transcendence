import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { VaultClient } from '@flaghub/vault';
import { loadConfig } from '../../src/config';
import { loadSecrets } from '../../src/secrets';

const log = { log: jest.fn(), warn: jest.fn(), error: jest.fn() };

function approleFiles() {
  const dir = mkdtempSync(join(tmpdir(), 'approle-'));
  writeFileSync(join(dir, 'role_id'), 'role\n');
  writeFileSync(join(dir, 'secret_id'), 'secret\n');
  return { VAULT_ROLE_ID_FILE: join(dir, 'role_id'), VAULT_SECRET_ID_FILE: join(dir, 'secret_id') };
}

function fakeClient(kv: Record<string, string>) {
  return {
    approleLogin: jest
      .fn()
      .mockResolvedValue({ token: 't', leaseDurationSec: 3600, renewable: true }),
    renewSelf: jest.fn(),
    kvGet: jest.fn().mockResolvedValue(kv),
  } as unknown as VaultClient & { kvGet: jest.Mock; approleLogin: jest.Mock };
}

describe('loadSecrets', () => {
  it('env mode: takes REDIS_PASSWORD, no Vault session', async () => {
    const r = await loadSecrets(
      loadConfig({ NODE_ENV: 'test', SECRETS_SOURCE: 'env', REDIS_PASSWORD: 'pw' }),
      log,
    );
    expect(r).toEqual({ secrets: { redisPassword: 'pw' }, session: null });
  });

  it('vault mode: logs in with the AppRole files and reads only flaghub/redis', async () => {
    const client = fakeClient({ password: 'redis-pw' });
    const r = await loadSecrets(loadConfig(approleFiles()), log, () => client);
    expect(r.secrets).toEqual({ redisPassword: 'redis-pw' });
    expect(client.approleLogin).toHaveBeenCalledWith('role', 'secret');
    expect(client.kvGet).toHaveBeenCalledTimes(1);
    expect(client.kvGet).toHaveBeenCalledWith('flaghub/redis');
    r.session!.stop();
  });

  it('vault mode: fails clearly when the password is missing', async () => {
    await expect(
      loadSecrets(loadConfig(approleFiles()), log, () => fakeClient({})),
    ).rejects.toThrow('Missing secret flaghub/redis.password');
  });
});
