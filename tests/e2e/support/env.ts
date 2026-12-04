import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');

/** Values from the stack's generated .env (process.env wins). */
export function envValue(key: string): string | undefined {
  if (process.env[key]) return process.env[key];
  const file = join(ROOT, '.env');
  if (!existsSync(file)) return undefined;
  const line = readFileSync(file, 'utf8')
    .split('\n')
    .find((l) => l.startsWith(`${key}=`));
  return line
    ?.slice(key.length + 1)
    .replace(/\s+#.*$/, '')
    .trim();
}

export function baseUrl(): string {
  return process.env.FLAGHUB_URL ?? `https://localhost:${envValue('HTTPS_PORT') ?? '8443'}`;
}

/** Seeded demo player (SEED_DEMO_DATA=true) and the bootstrap admin. */
export const DEMO = { username: 'neo', password: 'FlagHub-demo-2026' };
export const ADMIN = () => ({
  username: envValue('ADMIN_USERNAME') ?? 'admin',
  password: envValue('ADMIN_PASSWORD') ?? '',
});
