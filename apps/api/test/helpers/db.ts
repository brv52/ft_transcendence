import type { PrismaClient } from '@prisma/client';
import { isRetryableTxError } from '../../src/prisma/transactions';

/**
 * Empties every application table (keeps the migrations table). A background write still in
 * flight from the previous test (e.g. a queue result applied in a transaction) can deadlock with
 * the TRUNCATE's table locks; Postgres aborts one side, so retry.
 */
export async function resetDb(prisma: PrismaClient): Promise<void> {
  const rows = await prisma.$queryRaw<{ tablename: string }[]>`
    SELECT tablename FROM pg_tables WHERE schemaname = 'public' AND tablename <> '_prisma_migrations'`;
  if (rows.length === 0) return;
  const list = rows.map((r) => `"public"."${r.tablename}"`).join(', ');
  for (let attempt = 1; ; attempt++) {
    try {
      await prisma.$executeRawUnsafe(`TRUNCATE TABLE ${list} RESTART IDENTITY CASCADE`);
      return;
    } catch (err) {
      if (attempt >= 5 || !isRetryableTxError(err)) throw err;
      await new Promise((r) => setTimeout(r, 50 * attempt));
    }
  }
}
