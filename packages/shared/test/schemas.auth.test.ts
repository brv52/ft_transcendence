import { describe, expect, it } from 'vitest';
import {
  LoginDto,
  MfaVerifyDto,
  Password,
  PasswordChangeDto,
  RecoveryCodeSchema,
  RegisterDto,
  TotpCode,
  TwoFaDisableDto,
  Username,
} from '../src';

const ok = (s: { safeParse: (v: unknown) => { success: boolean } }, v: unknown) =>
  expect(s.safeParse(v).success).toBe(true);
const bad = (s: { safeParse: (v: unknown) => { success: boolean } }, v: unknown) =>
  expect(s.safeParse(v).success).toBe(false);

describe('Username', () => {
  it('accepts valid names incl. boundaries', () => {
    ['abc', 'a_b-c', 'A1234567890123456789', 'user_42'].forEach((v) => ok(Username, v));
  });
  it('rejects too short/long and bad charset', () => {
    ['ab', 'a'.repeat(21), 'with space', 'émile', 'a.b', '', 'x<script>'].forEach((v) =>
      bad(Username, v),
    );
  });
  it('rejects non-strings', () => {
    [null, undefined, 123, {}].forEach((v) => bad(Username, v));
  });
});

describe('Password', () => {
  it('requires 10–128 chars with lower, upper and digit', () => {
    ok(Password, 'Abcdefghi1');
    ok(Password, 'A1' + 'a'.repeat(126));
    bad(Password, 'Abcdefgh1'); // 9 chars
    bad(Password, 'A1' + 'a'.repeat(127)); // 129 chars
    bad(Password, 'abcdefghi1'); // no upper
    bad(Password, 'ABCDEFGHI1'); // no lower
    bad(Password, 'Abcdefghij'); // no digit
  });
});

describe('RegisterDto', () => {
  const valid = { email: 'a@b.co', username: 'alice', password: 'Sup3rSecret', acceptTerms: true };

  it('accepts a valid payload and trims email', () => {
    const r = RegisterDto.parse({ ...valid, email: '  a@b.co ' });
    expect(r.email).toBe('a@b.co');
  });
  it('requires acceptTerms === true with a readable message', () => {
    const r = RegisterDto.safeParse({ ...valid, acceptTerms: false });
    expect(r.success).toBe(false);
    if (!r.success) expect(r.error.issues[0]!.message).toMatch(/Terms/);
    bad(RegisterDto, { ...valid, acceptTerms: 'true' });
    bad(RegisterDto, { ...valid, acceptTerms: undefined });
  });
  it('rejects invalid email and overlong email', () => {
    bad(RegisterDto, { ...valid, email: 'not-an-email' });
    bad(RegisterDto, { ...valid, email: `${'a'.repeat(250)}@b.co` });
  });
  it('rejects missing fields', () => {
    bad(RegisterDto, {});
  });
});

describe('LoginDto', () => {
  it('accepts email or username', () => {
    ok(LoginDto, { login: 'alice', password: 'x' });
    ok(LoginDto, { login: 'alice@example.com', password: 'x' });
  });
  it('rejects empty password and short login', () => {
    bad(LoginDto, { login: 'alice', password: '' });
    bad(LoginDto, { login: 'al', password: 'x' });
    bad(LoginDto, { login: '   ab   ', password: 'x' });
  });
});

describe('TOTP and recovery codes', () => {
  it('TotpCode is exactly 6 digits', () => {
    ok(TotpCode, '012345');
    ['12345', '1234567', '12345a', ' 123456', ''].forEach((v) => bad(TotpCode, v));
  });
  it('RecoveryCode normalises case and whitespace', () => {
    expect(RecoveryCodeSchema.parse(' abcde-12345 ')).toBe('ABCDE-12345');
    ['ABCDE12345', 'ABCD-12345', 'ABCDE-123456', 'ABCDE_12345'].forEach((v) =>
      bad(RecoveryCodeSchema, v),
    );
  });
});

describe('MfaVerifyDto', () => {
  it('requires exactly one of code / recoveryCode', () => {
    ok(MfaVerifyDto, { mfaToken: 't', code: '123456' });
    ok(MfaVerifyDto, { mfaToken: 't', recoveryCode: 'ABCDE-12345' });
    bad(MfaVerifyDto, { mfaToken: 't' });
    bad(MfaVerifyDto, { mfaToken: 't', code: '123456', recoveryCode: 'ABCDE-12345' });
    bad(MfaVerifyDto, { mfaToken: '', code: '123456' });
  });
});

describe('PasswordChangeDto / TwoFaDisableDto', () => {
  it('requires a strong, different new password', () => {
    ok(PasswordChangeDto, { currentPassword: 'old', newPassword: 'Sup3rSecret' });
    bad(PasswordChangeDto, { currentPassword: 'Sup3rSecret', newPassword: 'Sup3rSecret' });
    bad(PasswordChangeDto, { currentPassword: 'old', newPassword: 'weak' });
  });
  it('2FA disable needs password and code', () => {
    ok(TwoFaDisableDto, { password: 'x', code: '123456' });
    bad(TwoFaDisableDto, { password: 'x' });
  });
});
