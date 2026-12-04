import pino from 'pino';

export type Logger = pino.Logger;

/** JSON logs to stdout; secrets never logged (flags travel in the job env and are redacted). */
export function createLogger(level: string, destination?: pino.DestinationStream): Logger {
  return pino(
    {
      level,
      base: { service: 'orchestrator' },
      redact: {
        paths: ['env', '*.env', 'data.env', 'job.data.env', 'password', '*.password'],
        censor: '[redacted]',
      },
      timestamp: pino.stdTimeFunctions.isoTime,
    },
    destination,
  );
}

/** Adapter for @flaghub/vault's logger interface. */
export function vaultLogger(logger: Logger) {
  const child = logger.child({ component: 'vault' });
  return {
    log: (m: string) => child.info(m),
    warn: (m: string) => child.warn(m),
    error: (m: string) => child.error(m),
  };
}
