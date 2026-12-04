import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { e2eDatabaseUrl } from '../helpers/e2e-env';

/** Applies migrations to the (disposable) test database once per run. */
export default function globalSetup(): void {
  execFileSync(
    'pnpm',
    ['exec', 'prisma', 'migrate', 'reset', '--force', '--skip-seed', '--skip-generate'],
    {
      cwd: join(__dirname, '..', '..'),
      env: { ...process.env, DATABASE_URL: e2eDatabaseUrl() },
      stdio: 'pipe',
    },
  );
}
