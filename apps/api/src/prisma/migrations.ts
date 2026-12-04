import { spawn } from 'node:child_process';
import { join } from 'node:path';

export class MigrationError extends Error {}

export interface MigrateOptions {
  /** Directory containing node_modules/.bin/prisma and prisma/schema.prisma (the app root). */
  cwd?: string;
  timeoutMs?: number;
}

/**
 * Runs `prisma migrate deploy` with the URL passed only through the child's environment (the
 * password comes from Vault and is never written to disk or argv). Resolves with the CLI output.
 */
export function runMigrations(databaseUrl: string, opts: MigrateOptions = {}): Promise<string> {
  const cwd = opts.cwd ?? join(__dirname, '..', '..');
  const bin = join(cwd, 'node_modules', '.bin', 'prisma');
  return new Promise((resolve, reject) => {
    const child = spawn(bin, ['migrate', 'deploy'], {
      cwd,
      env: { ...process.env, DATABASE_URL: databaseUrl, PRISMA_HIDE_UPDATE_MESSAGE: '1' },
      stdio: ['ignore', 'pipe', 'pipe'],
      timeout: opts.timeoutMs ?? 120_000,
    });
    let out = '';
    child.stdout.on('data', (d: Buffer) => (out += d.toString()));
    child.stderr.on('data', (d: Buffer) => (out += d.toString()));
    child.on('error', (err) => reject(new MigrationError(`Cannot run prisma: ${err.message}`)));
    child.on('close', (code, signal) => {
      // Never echo the URL back (it embeds the password).
      const safe = out.split(databaseUrl).join('<DATABASE_URL>');
      if (code === 0) resolve(safe);
      else
        reject(
          new MigrationError(
            `prisma migrate deploy failed (${signal ?? `exit ${code}`}):\n${safe}`,
          ),
        );
    });
  });
}
