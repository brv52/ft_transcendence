import { describe, expect, it } from 'vitest';
import { ApiError } from '@/lib/api';
import { createQueryClient } from './queryClient';

describe('createQueryClient', () => {
  it('retries network and 5xx failures twice, never 4xx; mutations never retry', () => {
    const opts = createQueryClient().getDefaultOptions();
    const retry = opts.queries!.retry as (n: number, e: unknown) => boolean;
    expect(retry(0, new TypeError('offline'))).toBe(true);
    expect(retry(1, new ApiError(503, 'x'))).toBe(true);
    expect(retry(2, new ApiError(503, 'x'))).toBe(false);
    expect(retry(0, new ApiError(404, 'x'))).toBe(false);
    expect(retry(0, new ApiError(429, 'x'))).toBe(false);
    expect(opts.mutations!.retry).toBe(false);
    expect(opts.queries!.refetchOnWindowFocus).toBe(false);
  });
});
