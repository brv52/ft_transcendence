import { Prisma, type PrismaClient } from '@prisma/client';

type TxClient = Prisma.TransactionClient;

/** Postgres serialization failure / deadlock surfaced by Prisma. */
export function isRetryableTxError(err: unknown): boolean {
  if (err instanceof Prisma.PrismaClientKnownRequestError) {
    if (err.code === 'P2034') return true;
    const meta = JSON.stringify(err.meta ?? {});
    return meta.includes('40001') || meta.includes('40P01');
  }
  const msg = err instanceof Error ? err.message : '';
  return /could not serialize access|deadlock detected|40001|40P01/.test(msg);
}

/** Retry delay before attempt `i + 1`: exponential, capped, with full jitter. */
export function backoffMs(i: number, base: number, cap: number, random = Math.random): number {
  return Math.floor(random() * Math.min(cap, base * 2 ** (i - 1)));
}

/**
 * Runs `fn` in a SERIALIZABLE transaction, retrying serialization failures (§12.3).
 * Exponential backoff with full jitter spreads a burst of conflicting transactions (many teams
 * solving the same challenge at once) instead of letting them collide again in lockstep.
 * Non-retryable errors (e.g. P2002 unique violations) propagate immediately.
 */
export async function serializable<T>(
  prisma: Pick<PrismaClient, '$transaction'>,
  fn: (tx: TxClient) => Promise<T>,
  opts: { attempts?: number; baseDelayMs?: number; maxDelayMs?: number } = {},
): Promise<T> {
  const attempts = opts.attempts ?? 10;
  const base = opts.baseDelayMs ?? 10;
  const cap = opts.maxDelayMs ?? 400;
  for (let i = 1; ; i++) {
    try {
      return await prisma.$transaction(fn, {
        isolationLevel: Prisma.TransactionIsolationLevel.Serializable,
      });
    } catch (err) {
      if (i >= attempts || !isRetryableTxError(err)) throw err;
      await new Promise((r) => setTimeout(r, backoffMs(i, base, cap)));
    }
  }
}

/** True for a unique-constraint violation (optionally on a given target column set). */
export function isUniqueViolation(err: unknown, target?: string): boolean {
  if (!(err instanceof Prisma.PrismaClientKnownRequestError) || err.code !== 'P2002') return false;
  if (!target) return true;
  return JSON.stringify(err.meta?.target ?? '').includes(target);
}
