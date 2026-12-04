import { loadSecretsFromEnv, loadSecretsFromVault } from './secrets.loader';
import { VaultClient } from '@flaghub/vault';

const K = 'k'.repeat(64);

const vaultData: Record<string, Record<string, string>> = {
  'flaghub/db': { password: 'dbpw' },
  'flaghub/redis': { password: 'redispw' },
  'flaghub/jwt': { access_secret: K, refresh_secret: K, mfa_secret: K },
  'flaghub/flags': { hmac_key: K },
  'flaghub/bootstrap': { admin_email: 'a@b.c', admin_username: 'admin', admin_password: 'pw' },
};

const clientWith = (data: Record<string, Record<string, string>>) => {
  const c = new VaultClient(async () => ({ status: 200, body: {} }));
  jest.spyOn(c, 'kvGet').mockImplementation(async (p) => data[p] ?? {});
  return c;
};

describe('loadSecretsFromVault', () => {
  it('maps every KV path to AppSecrets', async () => {
    await expect(loadSecretsFromVault(clientWith(vaultData))).resolves.toEqual({
      dbPassword: 'dbpw',
      redisPassword: 'redispw',
      jwtAccessSecret: K,
      jwtRefreshSecret: K,
      jwtMfaSecret: K,
      flagHmacKey: K,
      bootstrap: { adminEmail: 'a@b.c', adminUsername: 'admin', adminPassword: 'pw' },
    });
  });

  it('fails when a field is missing', async () => {
    await expect(
      loadSecretsFromVault(clientWith({ ...vaultData, 'flaghub/jwt': { access_secret: K } })),
    ).rejects.toThrow('Missing secret flaghub/jwt.refresh_secret');
  });

  it('rejects weak keys', async () => {
    await expect(
      loadSecretsFromVault(clientWith({ ...vaultData, 'flaghub/flags': { hmac_key: 'short' } })),
    ).rejects.toThrow('at least 32');
  });
});

describe('loadSecretsFromEnv', () => {
  const env = {
    DB_PASSWORD: 'x',
    JWT_ACCESS_SECRET: K,
    JWT_REFRESH_SECRET: K,
    JWT_MFA_SECRET: K,
    FLAG_HMAC_KEY: K,
    ADMIN_PASSWORD: 'Admin12345',
  };

  it('reads env with defaults for optional values', () => {
    expect(loadSecretsFromEnv(env)).toMatchObject({
      redisPassword: '',
      bootstrap: {
        adminEmail: 'admin@flaghub.local',
        adminUsername: 'admin',
        adminPassword: 'Admin12345',
      },
    });
  });

  it.each(['DB_PASSWORD', 'JWT_ACCESS_SECRET', 'FLAG_HMAC_KEY', 'ADMIN_PASSWORD'])(
    'requires %s',
    (k) => {
      expect(() => loadSecretsFromEnv({ ...env, [k]: undefined })).toThrow(k);
    },
  );
});
