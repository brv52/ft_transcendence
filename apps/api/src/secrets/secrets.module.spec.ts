import { Test } from '@nestjs/testing';
import { ConfigModule } from '../config/config.module';
import { HealthModule } from '../health/health.module';
import { HealthService } from '../health/health.service';
import { LocalCipher } from './ciphers';
import { SecretsModule } from './secrets.module';
import { APP_SECRETS, SECRET_CIPHER } from './secrets.types';

const K = 'k'.repeat(40);

describe('SecretsModule', () => {
  const saved = { ...process.env };
  afterEach(() => {
    process.env = { ...saved };
  });

  it('env mode: provides secrets and a local cipher, registers no vault check', async () => {
    Object.assign(process.env, {
      SECRETS_SOURCE: 'env',
      NODE_ENV: 'test',
      DB_PASSWORD: 'db',
      JWT_ACCESS_SECRET: K,
      JWT_REFRESH_SECRET: K,
      JWT_MFA_SECRET: K,
      FLAG_HMAC_KEY: K,
      ADMIN_PASSWORD: 'Admin12345',
    });
    const mod = await Test.createTestingModule({
      imports: [ConfigModule, HealthModule, SecretsModule],
    }).compile();
    await mod.init();
    expect(mod.get(APP_SECRETS)).toMatchObject({ dbPassword: 'db' });
    expect(mod.get(SECRET_CIPHER)).toBeInstanceOf(LocalCipher);
    expect(mod.get(HealthService).names()).not.toContain('vault');
    await mod.close();
  });

  it('vault mode: boot fails clearly when AppRole credentials are unavailable', async () => {
    Object.assign(process.env, {
      SECRETS_SOURCE: 'vault',
      NODE_ENV: 'test',
      VAULT_ADDR: 'http://127.0.0.1:1',
      VAULT_ROLE_ID_FILE: '/nonexistent/role_id',
      VAULT_SECRET_ID_FILE: '/nonexistent/secret_id',
    });
    await expect(
      Test.createTestingModule({ imports: [ConfigModule, HealthModule, SecretsModule] }).compile(),
    ).rejects.toThrow(/Cannot read AppRole credentials/);
  });
});
