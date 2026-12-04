import {
  Global,
  Inject,
  Logger,
  Module,
  type OnModuleDestroy,
  type OnModuleInit,
  Optional,
} from '@nestjs/common';
import { APP_CONFIG } from '../config/config.module';
import type { AppConfig } from '../config/config.schema';
import { HealthService } from '../health/health.service';
import { LocalCipher, TransitCipher } from './ciphers';
import { loadSecretsFromEnv, loadSecretsFromVault } from './secrets.loader';
import { APP_SECRETS, type AppSecrets, SECRET_CIPHER, VAULT_SESSION } from './secrets.types';
import { httpsTransport, VaultClient } from './vault.client';
import { VaultSession } from './vault.session';

export const VAULT_CLIENT = Symbol('VAULT_CLIENT');

/**
 * Provides AppSecrets and the SecretCipher. In vault mode the API logs in with its AppRole at
 * boot (failing fast with a clear error if Vault is unreachable) and keeps the token renewed.
 */
@Global()
@Module({
  providers: [
    {
      provide: VAULT_CLIENT,
      inject: [APP_CONFIG],
      useFactory: (c: AppConfig) =>
        c.SECRETS_SOURCE === 'vault'
          ? new VaultClient(httpsTransport(c.VAULT_ADDR, c.VAULT_CACERT))
          : null,
    },
    {
      provide: VAULT_SESSION,
      inject: [APP_CONFIG, VAULT_CLIENT],
      useFactory: async (c: AppConfig, client: VaultClient | null) => {
        if (!client) return null;
        const session = new VaultSession(client, {
          roleIdFile: c.VAULT_ROLE_ID_FILE,
          secretIdFile: c.VAULT_SECRET_ID_FILE,
          logger: new Logger('Vault'),
        });
        await session.start();
        return session;
      },
    },
    {
      provide: APP_SECRETS,
      inject: [APP_CONFIG, VAULT_CLIENT, VAULT_SESSION],
      useFactory: (
        c: AppConfig,
        client: VaultClient | null,
        session: VaultSession | null,
      ): Promise<AppSecrets> =>
        client && session
          ? session.withRetry(() => loadSecretsFromVault(client))
          : Promise.resolve(loadSecretsFromEnv(process.env)),
    },
    {
      provide: SECRET_CIPHER,
      inject: [VAULT_CLIENT, VAULT_SESSION, APP_SECRETS],
      useFactory: (
        client: VaultClient | null,
        session: VaultSession | null,
        secrets: AppSecrets,
      ) =>
        client && session
          ? new TransitCipher(client, session)
          : new LocalCipher(secrets.flagHmacKey),
    },
  ],
  exports: [APP_SECRETS, SECRET_CIPHER, VAULT_CLIENT],
})
export class SecretsModule implements OnModuleInit, OnModuleDestroy {
  constructor(
    @Inject(VAULT_SESSION) private readonly session: VaultSession | null,
    @Inject(VAULT_CLIENT) private readonly client: VaultClient | null,
    @Optional() private readonly health?: HealthService,
  ) {}

  onModuleInit(): void {
    const client = this.client;
    if (client && this.health) {
      this.health.register('vault', async () => {
        const { ttlSec } = await client.lookupSelf();
        if (ttlSec <= 0) throw new Error('Vault token expired');
      });
    }
  }

  onModuleDestroy(): void {
    this.session?.stop();
  }
}
