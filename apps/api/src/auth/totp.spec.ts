import { RecoveryCodeSchema } from '@flaghub/shared';
import { generateRecoveryCodes, generateTotpSecret, matchTotp, totp } from './totp';

describe('totp helpers', () => {
  const secret = generateTotpSecret();
  const at = (ms: number) => totp.clone({ epoch: ms }).generate(secret);
  const T0 = 1_700_000_010_000; // 10s into a step

  it('generates a 32-char base32 secret (20 bytes)', () => {
    expect(secret).toMatch(/^[A-Z2-7]{32}$/);
    expect(generateTotpSecret()).not.toBe(secret);
  });

  it('returns the matched absolute step for the current code', () => {
    expect(matchTotp(at(T0), secret, T0)).toBe(Math.floor(T0 / 30_000));
  });

  it('accepts ±1 step (clock drift) and reports the right step', () => {
    expect(matchTotp(at(T0 - 30_000), secret, T0)).toBe(Math.floor(T0 / 30_000) - 1);
    expect(matchTotp(at(T0 + 30_000), secret, T0)).toBe(Math.floor(T0 / 30_000) + 1);
  });

  it('rejects codes outside the window, wrong codes and malformed input', () => {
    expect(matchTotp(at(T0 - 90_000), secret, T0)).toBeNull();
    const wrong = String((Number(at(T0)) + 1) % 1_000_000).padStart(6, '0');
    expect(matchTotp(wrong, secret, T0)).toBeNull();
    expect(matchTotp('12345', secret, T0)).toBeNull();
    expect(matchTotp('abcdef', secret, T0)).toBeNull();
    expect(matchTotp(' 123456', secret, T0)).toBeNull();
  });

  it('generates 10 unique recovery codes in the shared format without ambiguous characters', () => {
    const codes = generateRecoveryCodes();
    expect(codes).toHaveLength(10);
    expect(new Set(codes).size).toBe(10);
    for (const c of codes) {
      expect(RecoveryCodeSchema.safeParse(c).success).toBe(true);
      expect(c).not.toMatch(/[01OI]/);
    }
    expect(generateRecoveryCodes(3)).toHaveLength(3);
  });
});
