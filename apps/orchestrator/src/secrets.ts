import { httpsTransport, VaultClient, VaultError, VaultSession } from '@flaghub/vault';
import type { OrchestratorConfig } from './config';

export interface OrchestratorSecrets {
  redisPassword: string;
}

export interface LoadedSecrets {
  secrets: OrchestratorSecrets;
  /** Keeps the AppRole token renewed; stop() on shutdown. Null in env mode. */
  session: VaultSession | null;
}

type Log = { log: (m: string) => void; warn: (m: string) => void; error: (m: string) => void };

/**
 * The orchestrator's AppRole can read only secret/flaghub/redis (infra/vault/policies/orchestrator.hcl):
 * it never sees the flag HMAC key, flags arrive in the job payload.
 */
export async function loadSecrets(
  config: OrchestratorConfig,
  logger: Log,
  makeClient: (c: OrchestratorConfig) => VaultClient = (c) =>
    new VaultClient(httpsTransport(c.VAULT_ADDR, c.VAULT_CACERT)),
): Promise<LoadedSecrets> {
  if (config.SECRETS_SOURCE === 'env') {
    return { secrets: { redisPassword: config.REDIS_PASSWORD }, session: null };
  }
  const client = makeClient(config);
  const session = new VaultSession(client, {
    roleIdFile: config.VAULT_ROLE_ID_FILE,
    secretIdFile: config.VAULT_SECRET_ID_FILE,
    logger,
  });
  await session.start();
  const redis = await session.withRetry(() => client.kvGet('flaghub/redis'));
  const redisPassword = redis?.password;
  if (!redisPassword) {
    session.stop();
    throw new VaultError('Missing secret flaghub/redis.password');
  }
  return { secrets: { redisPassword }, session };
}
