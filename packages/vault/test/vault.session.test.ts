import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { VaultClient, VaultError, type LoginResult } from '../src/vault.client';
import { VaultSession } from '../src/vault.session';

const login = (lease = 3600, renewable = true): LoginResult => ({
  token: 't',
  leaseDurationSec: lease,
  renewable,
});

function setup(files: Record<string, string> = { '/r': 'role\n', '/s': ' secret ' }) {
  const client = new VaultClient(async () => ({ status: 200, body: {} }));
  const approleLogin = vi.spyOn(client, 'approleLogin').mockResolvedValue(login());
  const renewSelf = vi.spyOn(client, 'renewSelf').mockResolvedValue(login());
  const logger = { log: vi.fn(), warn: vi.fn(), error: vi.fn() };
  const session = new VaultSession(client, {
    roleIdFile: '/r',
    secretIdFile: '/s',
    logger,
    readFileFn: async (p) => {
      if (!(p in files)) throw new Error(`ENOENT ${p}`);
      return files[p]!;
    },
  });
  return { client, session, approleLogin, renewSelf, logger };
}

describe('VaultSession', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('logs in with trimmed credentials from files', async () => {
    const { session, approleLogin } = setup();
    await session.start();
    expect(approleLogin).toHaveBeenCalledWith('role', 'secret');
    session.stop();
  });

  it('fails clearly when credential files are missing or empty', async () => {
    await expect(setup({}).session.start()).rejects.toThrow(
      /Cannot read AppRole credentials: ENOENT/,
    );
    await expect(setup({ '/r': ' ', '/s': 'x' }).session.start()).rejects.toThrow('empty');
  });

  it('renews at 2/3 of the lease (min 5s)', async () => {
    const { session, renewSelf } = setup();
    expect(session.nextDelayMs(login(3600))).toBe(2400_000);
    expect(session.nextDelayMs(login(3))).toBe(5000);
    await session.start();
    expect(renewSelf).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(2400_000);
    expect(renewSelf).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(2400_000);
    expect(renewSelf).toHaveBeenCalledTimes(2);
    session.stop();
  });

  it('logs in again when renewal fails', async () => {
    const { session, renewSelf, approleLogin, logger } = setup();
    renewSelf.mockRejectedValueOnce(new VaultError('denied', 403));
    await session.refresh(true);
    expect(logger.warn).toHaveBeenCalled();
    expect(approleLogin).toHaveBeenCalledTimes(1);
    session.stop();
  });

  it('logs in again near max TTL (short renewed lease) or when not renewable', async () => {
    const { session, renewSelf, approleLogin } = setup();
    renewSelf.mockResolvedValueOnce(login(10));
    await session.refresh(true);
    expect(approleLogin).toHaveBeenCalledTimes(1);
    await session.refresh(false);
    expect(approleLogin).toHaveBeenCalledTimes(2);
    expect(renewSelf).toHaveBeenCalledTimes(1);
    session.stop();
  });

  it('keeps retrying when re-authentication fails', async () => {
    const { session, approleLogin, logger } = setup();
    approleLogin.mockRejectedValueOnce(new Error('vault down'));
    await session.refresh(false);
    expect(logger.error).toHaveBeenCalledWith(expect.stringContaining('vault down'));
    await vi.advanceTimersByTimeAsync(10_000);
    expect(approleLogin).toHaveBeenCalledTimes(2);
    session.stop();
  });

  it('does nothing after stop and does not schedule for zero leases', async () => {
    const { session, approleLogin, renewSelf } = setup();
    approleLogin.mockResolvedValue(login(0));
    await session.start();
    await vi.advanceTimersByTimeAsync(10_000_000);
    expect(renewSelf).not.toHaveBeenCalled();
    session.stop();
    await session.refresh(true);
    expect(renewSelf).not.toHaveBeenCalled();
  });

  it('withRetry re-authenticates once on 403 and rethrows other errors', async () => {
    const { session, approleLogin } = setup();
    const fn = vi
      .fn()
      .mockRejectedValueOnce(new VaultError('expired', 403))
      .mockResolvedValueOnce('ok');
    await expect(session.withRetry(fn)).resolves.toBe('ok');
    expect(approleLogin).toHaveBeenCalledTimes(1);
    expect(fn).toHaveBeenCalledTimes(2);
    await expect(
      session.withRetry(() => Promise.reject(new VaultError('nope', 500))),
    ).rejects.toThrow('nope');
    await expect(session.withRetry(() => Promise.reject(new Error('plain')))).rejects.toThrow(
      'plain',
    );
    expect(approleLogin).toHaveBeenCalledTimes(1);
    session.stop();
  });
});
