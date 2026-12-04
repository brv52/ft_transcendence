import { randomUUID } from 'node:crypto';
import type Redis from 'ioredis';

// Delete only if we still hold it: a holder whose TTL lapsed can never release someone else's lock.
const RELEASE = `if redis.call('GET', KEYS[1]) == ARGV[1] then return redis.call('DEL', KEYS[1]) end return 0`;

export class LockBusyError extends Error {
  constructor(readonly key: string) {
    super(`Lock ${key} is busy`);
  }
}

/**
 * Runs `fn` while holding a Redis lock (SET NX PX). Waits up to `waitMs` for the lock, then throws
 * LockBusyError. The TTL bounds how long a crashed holder can block others.
 */
export async function withLock<T>(
  redis: Redis,
  key: string,
  fn: () => Promise<T>,
  {
    ttlMs = 5000,
    waitMs = 2000,
    retryMs = 50,
  }: { ttlMs?: number; waitMs?: number; retryMs?: number } = {},
): Promise<T> {
  const token = randomUUID();
  const deadline = Date.now() + waitMs;
  while ((await redis.set(key, token, 'PX', ttlMs, 'NX')) !== 'OK') {
    if (Date.now() >= deadline) throw new LockBusyError(key);
    await new Promise((r) => setTimeout(r, retryMs));
  }
  try {
    return await fn();
  } finally {
    await redis.eval(RELEASE, 1, key, token);
  }
}
