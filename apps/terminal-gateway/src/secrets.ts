import { httpsTransport, VaultClient, VaultError, VaultSession } from '@flaghub/vault';
import type { GatewayConfig } from './config';

export interface GatewaySecrets {
  redisPassword: string;
  ticketSecret: string;
}

export interface LoadedSecrets {
  secrets: GatewaySecrets;
  session: VaultSession | null;
}

type Log = { log: (m: string) => void; warn: (m: string) => void; error: (m: string) => void };

/**
 * AppRole `terminal-gateway` reads only secret/flaghub/redis and secret/flaghub/terminal
 * (infra/vault/policies/terminal-gateway.hcl).
 */
export async function loadSecrets(
  config: GatewayConfig,
  logger: Log,
  makeClient: (c: GatewayConfig) => VaultClient = (c) =>
    new VaultClient(httpsTransport(c.VAULT_ADDR, c.VAULT_CACERT)),
): Promise<LoadedSecrets> {
  if (config.SECRETS_SOURCE === 'env')
    return {
      secrets: {
        redisPassword: config.REDIS_PASSWORD,
        ticketSecret: config.TERMINAL_TICKET_SECRET,
      },
      session: null,
    };
  const client = makeClient(config);
  const session = new VaultSession(client, {
    roleIdFile: config.VAULT_ROLE_ID_FILE,
    secretIdFile: config.VAULT_SECRET_ID_FILE,
    logger,
  });
  await session.start();
  try {
    const [redis, terminal] = await Promise.all([
      session.withRetry(() => client.kvGet('flaghub/redis')),
      session.withRetry(() => client.kvGet('flaghub/terminal')),
    ]);
    if (!redis?.password) throw new VaultError('Missing secret flaghub/redis.password');
    const ticketSecret = terminal?.ticket_secret ?? '';
    if (ticketSecret.length < 32)
      throw new VaultError('Secret flaghub/terminal.ticket_secret is missing or shorter than 32');
    return { secrets: { redisPassword: redis.password, ticketSecret }, session };
  } catch (err) {
    session.stop();
    throw err;
  }
}
