import { describe, expect, it } from 'vitest';
import {
  type ChallengeCard,
  type ChallengeCardGuest,
  isFullCard,
  isMfaChallenge,
  type LoginResponse,
} from '../src';

describe('views', () => {
  it('isMfaChallenge tells the 2FA step from a session', () => {
    const mfa: LoginResponse = { mfaRequired: true, mfaToken: 't' };
    const session = { accessToken: 'a', user: {} } as LoginResponse;
    expect(isMfaChallenge(mfa)).toBe(true);
    expect(isMfaChallenge(session)).toBe(false);
  });

  it('isFullCard tells a signed-in card from a guest one', () => {
    const guest: ChallengeCardGuest = {
      id: '1',
      slug: 's',
      title: 't',
      category: 'web',
      difficulty: 'EASY',
    };
    const full: ChallengeCard = {
      ...guest,
      value: 0,
      solves: 0,
      solvedByMyTeam: false,
      instanceType: 'NONE',
      hasFiles: false,
      deployKind: 'NONE',
      security: 'STRICT',
      flags: [],
      completedByMyTeam: false,
    };
    expect(isFullCard(guest)).toBe(false);
    // value 0 (fully decayed) is still a full card.
    expect(isFullCard(full)).toBe(true);
  });
});
