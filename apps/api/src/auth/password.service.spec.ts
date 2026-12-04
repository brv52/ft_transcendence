import { PasswordService } from './password.service';

describe('PasswordService', () => {
  const svc = new PasswordService();

  it('hashes with argon2id and the configured cost', async () => {
    const h = await svc.hash('Sup3rSecret');
    expect(h).toMatch(/^\$argon2id\$v=19\$m=19456,t=2,p=1\$/);
    expect(await svc.verify(h, 'Sup3rSecret')).toBe(true);
    expect(await svc.verify(h, 'sup3rsecret')).toBe(false);
  });

  it('salts every hash', async () => {
    expect(await svc.hash('same')).not.toBe(await svc.hash('same'));
  });

  it('returns false (never throws) for malformed hashes', async () => {
    expect(await svc.verify('not-a-hash', 'x')).toBe(false);
  });

  it('verifyDummy always fails', async () => {
    expect(await svc.verifyDummy('anything')).toBe(false);
    expect(await svc.verifyDummy('anything')).toBe(false);
  });
});
