import { readFile } from 'node:fs/promises';
import { type LoginResult, type VaultClient, VaultError } from './vault.client';

export interface VaultSessionOptions {
  roleIdFile: string;
  secretIdFile: string;
  /** Renew at this fraction of the lease (default 2/3). */
  renewAt?: number;
  logger?: { log(msg: string): void; warn(msg: string): void; error(msg: string): void };
  readFileFn?: (path: string) => Promise<string>;
}

/**
 * Keeps an AppRole token alive: logs in, renews at 2/3 of the lease, falls back to a fresh
 * login when renewal fails or the token is not renewable, and retries a call once after a
 * permission error (expired token).
 */
export class VaultSession {
  private timer: NodeJS.Timeout | null = null;
  private stopped = false;
  private readonly renewAt: number;
  private readonly readFileFn: (path: string) => Promise<string>;

  constructor(
    private readonly client: VaultClient,
    private readonly opts: VaultSessionOptions,
  ) {
    this.renewAt = opts.renewAt ?? 2 / 3;
    this.readFileFn = opts.readFileFn ?? ((p) => readFile(p, 'utf8'));
  }

  async start(): Promise<LoginResult> {
    this.stopped = false;
    const res = await this.login();
    this.schedule(res);
    return res;
  }

  stop(): void {
    this.stopped = true;
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
  }

  private async login(): Promise<LoginResult> {
    let roleId: string;
    let secretId: string;
    try {
      [roleId, secretId] = await Promise.all([
        this.readFileFn(this.opts.roleIdFile),
        this.readFileFn(this.opts.secretIdFile),
      ]);
    } catch (err) {
      throw new VaultError(
        `Cannot read AppRole credentials: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
    if (!roleId.trim() || !secretId.trim())
      throw new VaultError('AppRole credential files are empty');
    return this.client.approleLogin(roleId.trim(), secretId.trim());
  }

  /** Visible for tests. */
  nextDelayMs(res: LoginResult): number {
    const seconds = Math.max(5, Math.floor(res.leaseDurationSec * this.renewAt));
    return seconds * 1000;
  }

  private schedule(res: LoginResult): void {
    if (this.stopped || res.leaseDurationSec <= 0) return;
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => void this.refresh(res.renewable), this.nextDelayMs(res));
    this.timer.unref();
  }

  /** Visible for tests. */
  async refresh(renewable: boolean): Promise<void> {
    if (this.stopped) return;
    try {
      if (renewable) {
        try {
          const r = await this.client.renewSelf();
          // Near max TTL Vault returns a shorter lease than requested: re-login instead.
          if (r.leaseDurationSec > 30) {
            this.schedule(r);
            return;
          }
        } catch (err) {
          this.opts.logger?.warn(`Vault token renewal failed, logging in again: ${String(err)}`);
        }
      }
      this.schedule(await this.login());
    } catch (err) {
      this.opts.logger?.error(`Vault re-authentication failed, retrying in 10s: ${String(err)}`);
      this.schedule({ token: '', leaseDurationSec: 15, renewable: false });
    }
  }

  /** Runs `fn`, re-authenticating once on 403 (expired/revoked token). */
  async withRetry<T>(fn: () => Promise<T>): Promise<T> {
    try {
      return await fn();
    } catch (err) {
      if (err instanceof VaultError && err.status === 403) {
        this.schedule(await this.login());
        return fn();
      }
      throw err;
    }
  }
}
