import { Prisma } from '@prisma/client';
import { isRetryableTxError, isUniqueViolation, serializable } from './transactions';

const known = (code: string, meta?: Record<string, unknown>) =>
  new Prisma.PrismaClientKnownRequestError('x', { code, clientVersion: '5', meta });

describe('isRetryableTxError', () => {
  it.each([
    [known('P2034'), true],
    [known('P2010', { code: '40001' }), true],
    [known('P2010', { code: '40P01' }), true],
    [new Error('could not serialize access due to concurrent update'), true],
    [new Error('deadlock detected'), true],
    [known('P2002'), false],
    [new Error('other'), false],
    ['string', false],
  ])('%p → %p', (err, expected) => {
    expect(isRetryableTxError(err)).toBe(expected);
  });
});

describe('isUniqueViolation', () => {
  it('detects P2002 and optionally matches the target', () => {
    const e = known('P2002', { target: ['challengeId', 'teamId'] });
    expect(isUniqueViolation(e)).toBe(true);
    expect(isUniqueViolation(e, 'teamId')).toBe(true);
    expect(isUniqueViolation(e, 'email')).toBe(false);
    expect(isUniqueViolation(known('P2025'))).toBe(false);
    expect(isUniqueViolation(new Error('x'))).toBe(false);
  });
});

describe('serializable', () => {
  it('runs in a SERIALIZABLE transaction', async () => {
    const $transaction = jest.fn(async (fn: (tx: unknown) => Promise<number>) => fn({}));
    await expect(serializable({ $transaction } as never, async () => 42)).resolves.toBe(42);
    expect($transaction).toHaveBeenCalledWith(expect.any(Function), {
      isolationLevel: 'Serializable',
    });
  });

  it('retries serialization failures and eventually succeeds', async () => {
    const $transaction = jest
      .fn()
      .mockRejectedValueOnce(known('P2034'))
      .mockRejectedValueOnce(new Error('could not serialize access'))
      .mockResolvedValueOnce('ok');
    await expect(
      serializable({ $transaction } as never, async () => 'ok', { baseDelayMs: 1 }),
    ).resolves.toBe('ok');
    expect($transaction).toHaveBeenCalledTimes(3);
  });

  it('gives up after the attempt budget', async () => {
    const $transaction = jest.fn().mockRejectedValue(known('P2034'));
    await expect(
      serializable({ $transaction } as never, async () => 1, { attempts: 2, baseDelayMs: 1 }),
    ).rejects.toMatchObject({
      code: 'P2034',
    });
    expect($transaction).toHaveBeenCalledTimes(2);
  });

  it('does not retry non-retryable errors', async () => {
    const $transaction = jest.fn().mockRejectedValue(known('P2002'));
    await expect(serializable({ $transaction } as never, async () => 1)).rejects.toMatchObject({
      code: 'P2002',
    });
    expect($transaction).toHaveBeenCalledTimes(1);
  });
});
