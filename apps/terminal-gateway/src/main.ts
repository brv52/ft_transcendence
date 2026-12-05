import Redis from 'ioredis';
import pino from 'pino';
import { buildApp } from './app';
import { loadConfig } from './config';
import { loadSecrets } from './secrets';
import { RedisGatewayStore } from './store';

async function main(): Promise<void> {
  const config = loadConfig();
  const logger = pino({
    level: config.LOG_LEVEL,
    base: { service: 'terminal-gateway' },
    timestamp: pino.stdTimeFunctions.isoTime,
  });
  const vaultLog = logger.child({ component: 'vault' });
  const { secrets, session } = await loadSecrets(config, {
    log: (m) => vaultLog.info(m),
    warn: (m) => vaultLog.warn(m),
    error: (m) => vaultLog.error(m),
  });
  const redis = new Redis({
    host: config.REDIS_HOST,
    port: config.REDIS_PORT,
    password: secrets.redisPassword || undefined,
  });
  const app = buildApp({
    publicOrigins: config.PUBLIC_ORIGIN,
    ticketSecret: secrets.ticketSecret,
    maxSessions: config.TERMINAL_MAX_SESSIONS_PER_BOX,
    cookieTtlSec: config.TERMINAL_COOKIE_TTL_SEC,
    store: new RedisGatewayStore(redis),
    logger,
  });
  await app.listen({ host: '0.0.0.0', port: config.PORT });
  logger.info({ port: config.PORT, origins: config.PUBLIC_ORIGIN }, 'Terminal gateway ready');

  const shutdown = async (signal: string) => {
    logger.info({ signal }, 'Shutting down');
    await app.close();
    session?.stop();
    redis.disconnect();
    process.exit(0);
  };
  process.once('SIGTERM', () => void shutdown('SIGTERM'));
  process.once('SIGINT', () => void shutdown('SIGINT'));
}

main().catch((err: unknown) => {
  process.stderr.write(
    `${JSON.stringify({ level: 'fatal', msg: 'Terminal gateway failed to start', err: String(err) })}\n`,
  );
  process.exit(1);
});
