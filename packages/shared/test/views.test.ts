import { describe, expect, it } from 'vitest';
import { isMfaChallenge, type LoginResponse } from '../src';

describe('views', () => {
  it('isMfaChallenge tells the 2FA step from a session', () => {
    const mfa: LoginResponse = { mfaRequired: true, mfaToken: 't' };
    const session = { accessToken: 'a', user: {} } as LoginResponse;
    expect(isMfaChallenge(mfa)).toBe(true);
    expect(isMfaChallenge(session)).toBe(false);
  });
});
