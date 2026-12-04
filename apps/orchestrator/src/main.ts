import { INSTANCES_QUEUE } from '@flaghub/shared';
import { Worker } from 'bullmq';
import Redis from 'ioredis';
import { loadConfig, portsOf } from './config';
import { DockerRuntime } from './docker-runtime';
import { createHealthServer } from './health';
import { InstanceService } from './instances';
import { createLogger, vaultLogger } from './logger';
import { Maintenance } from './maintenance';
import { RedisPortPool } from './ports';
import { waitForPort } from './probe';
import { createProcessor } from './processor';
import { RedisInstanceState } from './redis-state';
import { PeriodicTask } from './scheduler';
import { loadSecrets } from './secrets';

async function main(): Promise<void> {
  const config = loadConfig();
  const logger = createLogger(config.LOG_LEVEL);
  const { secrets, session } = await loadSecrets(config, vaultLogger(logger));

  const redisOpts = {
    host: config.REDIS_HOST,
    port: config.REDIS_PORT,
    password: secrets.redisPassword || undefined,
  };
  const redis = new Redis(redisOpts);
  const runtime = DockerRuntime.fromHost(config.DOCKER_HOST);
  await runtime.ping(); // fail fast if the socket proxy is unreachable

  const ports = new RedisPortPool(redis, portsOf(config.INSTANCE_PORT_RANGE));
  const state = new RedisInstanceState(redis);
  const instances = new InstanceService(
    runtime,
    ports,
    {
      blockEgress: config.INSTANCE_BLOCK_EGRESS,
      probeHost: config.PROBE_HOST,
      readyTimeoutMs: config.READY_TIMEOUT_MS,
      waitForPort,
    },
    logger,
  );
  const maintenance = new Maintenance(runtime, ports, state, instances, logger);

  // Boot: converge Docker to the state, then rebuild the port pool, before consuming any job.
  const boot = await maintenance.reconcile();
  const inUse = await maintenance.rebuildPortPool();
  logger.info({ ...boot, portsInUse: inUse }, 'Boot reconciliation done');

  const worker = new Worker(INSTANCES_QUEUE, createProcessor(instances), {
    connection: { ...redisOpts, maxRetriesPerRequest: null },
    concurrency: config.WORKER_CONCURRENCY,
  });
  worker.on('failed', (job, err) =>
    logger.warn({ jobId: job?.id, err: err.message }, 'Job failed'),
  );

  const reaper = new PeriodicTask(
    'reaper',
    config.REAPER_INTERVAL_MS,
    () => maintenance.reap(),
    logger,
  );
  const reconciler = new PeriodicTask(
    'reconcile',
    config.RECONCILE_INTERVAL_MS,
    () => maintenance.reconcile(),
    logger,
  );
  reaper.start();
  reconciler.start();

  const health = createHealthServer({
    redis: async () => {
      await redis.ping();
    },
    docker: () => runtime.ping(),
    worker: async () => {
      if (!worker.isRunning()) throw new Error('worker stopped');
    },
  });
  health.listen(config.HEALTH_PORT);
  logger.info({ concurrency: config.WORKER_CONCURRENCY }, 'Orchestrator ready');

  const shutdown = async (signal: string) => {
    logger.info({ signal }, 'Shutting down');
    health.close();
    await Promise.all([reaper.stop(), reconciler.stop()]);
    await worker.close(); // lets in-flight jobs finish
    session?.stop();
    redis.disconnect();
    process.exit(0);
  };
  process.once('SIGTERM', () => void shutdown('SIGTERM'));
  process.once('SIGINT', () => void shutdown('SIGINT'));
}

main().catch((err: unknown) => {
  process.stderr.write(
    `${JSON.stringify({ level: 'fatal', msg: 'Orchestrator failed to start', err: String(err) })}\n`,
  );
  process.exit(1);
});
