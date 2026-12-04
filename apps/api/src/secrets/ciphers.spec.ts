import { LocalCipher, TransitCipher } from './ciphers';
import { VaultClient } from './vault.client';
import { VaultSession } from './vault.session';

describe('LocalCipher', () => {
  const c = new LocalCipher('m'.repeat(64));

  it('round-trips and uses a random IV', async () => {
    const a = await c.encrypt('JBSWY3DPEHPK3PXP');
    const b = await c.encrypt('JBSWY3DPEHPK3PXP');
    expect(a).toMatch(/^local:v1:[A-Za-z0-9_-]+$/);
    expect(a).not.toBe(b);
    await expect(c.decrypt(a)).resolves.toBe('JBSWY3DPEHPK3PXP');
    await expect(c.decrypt(await c.encrypt(''))).resolves.toBe('');
  });

  it('detects tampering and wrong keys', async () => {
    const ct = await c.encrypt('secret');
    const raw = Buffer.from(ct.slice(9), 'base64url');
    raw[raw.length - 1] = raw[raw.length - 1]! ^ 1;
    await expect(c.decrypt(`local:v1:${raw.toString('base64url')}`)).rejects.toThrow();
    await expect(new LocalCipher('other'.repeat(10)).decrypt(ct)).rejects.toThrow();
  });

  it('rejects foreign or truncated ciphertexts', async () => {
    await expect(c.decrypt('vault:v1:abc')).rejects.toThrow('Not a local ciphertext');
    await expect(c.decrypt('local:v1:AAAA')).rejects.toThrow('too short');
  });
});

describe('TransitCipher', () => {
  const client = new VaultClient(async () => ({ status: 200, body: {} }));
  const session = new VaultSession(client, { roleIdFile: '', secretIdFile: '' });
  const cipher = new TransitCipher(client, session);

  it('delegates to the totp transit key through the session retry', async () => {
    jest.spyOn(client, 'transitEncrypt').mockResolvedValue('vault:v1:zzz');
    jest.spyOn(client, 'transitDecrypt').mockResolvedValue('plain');
    const retry = jest.spyOn(session, 'withRetry');
    await expect(cipher.encrypt('plain')).resolves.toBe('vault:v1:zzz');
    await expect(cipher.decrypt('vault:v1:zzz')).resolves.toBe('plain');
    expect(client.transitEncrypt).toHaveBeenCalledWith('totp', 'plain');
    expect(retry).toHaveBeenCalledTimes(2);
  });

  it('refuses non-transit ciphertexts without calling Vault', async () => {
    await expect(cipher.decrypt('local:v1:abc')).rejects.toThrow('Not a Vault transit ciphertext');
  });
});
