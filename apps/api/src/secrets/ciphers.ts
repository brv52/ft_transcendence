import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from 'node:crypto';
import type { SecretCipher } from './secrets.types';
import type { VaultSession } from './vault.session';
import type { VaultClient } from './vault.client';

/** Vault Transit (production): ciphertext "vault:v1:…"; the key never leaves Vault. */
export class TransitCipher implements SecretCipher {
  constructor(
    private readonly client: VaultClient,
    private readonly session: VaultSession,
    private readonly keyName = 'totp',
  ) {}

  encrypt(plaintext: string): Promise<string> {
    return this.session.withRetry(() => this.client.transitEncrypt(this.keyName, plaintext));
  }

  decrypt(ciphertext: string): Promise<string> {
    if (!ciphertext.startsWith('vault:v'))
      return Promise.reject(new Error('Not a Vault transit ciphertext'));
    return this.session.withRetry(() => this.client.transitDecrypt(this.keyName, ciphertext));
  }
}

const LOCAL_PREFIX = 'local:v1:';

/**
 * Development/test fallback (SECRETS_SOURCE=env): AES-256-GCM with a key derived by HKDF from a
 * master secret. Format: "local:v1:" + base64url(iv | tag | ciphertext).
 */
export class LocalCipher implements SecretCipher {
  private readonly key: Buffer;

  constructor(masterSecret: string) {
    this.key = Buffer.from(hkdfSync('sha256', masterSecret, 'flaghub', 'totp-local-cipher', 32));
  }

  async encrypt(plaintext: string): Promise<string> {
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', this.key, iv);
    const ct = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
    return LOCAL_PREFIX + Buffer.concat([iv, cipher.getAuthTag(), ct]).toString('base64url');
  }

  async decrypt(ciphertext: string): Promise<string> {
    if (!ciphertext.startsWith(LOCAL_PREFIX)) throw new Error('Not a local ciphertext');
    const raw = Buffer.from(ciphertext.slice(LOCAL_PREFIX.length), 'base64url');
    if (raw.length < 28) throw new Error('Ciphertext too short');
    const decipher = createDecipheriv('aes-256-gcm', this.key, raw.subarray(0, 12));
    decipher.setAuthTag(raw.subarray(12, 28));
    return Buffer.concat([decipher.update(raw.subarray(28)), decipher.final()]).toString('utf8');
  }
}
