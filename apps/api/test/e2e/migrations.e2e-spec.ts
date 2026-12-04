import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { MigrationError, runMigrations } from '../../src/prisma/migrations';
import { e2eDatabaseUrl } from '../helpers/e2e-env';

describe('runMigrations (e2e)', () => {
  it('applies pending migrations (none left after global setup)', async () => {
    const out = await runMigrations(e2eDatabaseUrl());
    expect(out).toMatch(/No pending migrations|migrations? (have been )?applied/i);
  });

  it('fails with MigrationError and never echoes the URL (password) back', async () => {
    const bad = e2eDatabaseUrl().replace(/:([^:@/]+)@/, ':Wr0ngSecretPw@');
    const err = (await runMigrations(bad).catch((e: unknown) => e)) as Error;
    expect(err).toBeInstanceOf(MigrationError);
    expect(err.message).toMatch(/prisma migrate deploy failed/);
    expect(err.message).not.toContain('Wr0ngSecretPw');
  });

  it('reports a missing prisma binary clearly', async () => {
    const empty = mkdtempSync(join(tmpdir(), 'nomig-'));
    await expect(runMigrations(e2eDatabaseUrl(), { cwd: empty })).rejects.toThrow(
      /Cannot run prisma/,
    );
  });
});
