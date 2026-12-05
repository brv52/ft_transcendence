import { describe, expect, it } from 'vitest';
import {
  ATTACKBOX_KEYS,
  AttackboxTarget,
  attackboxContainerName,
  decodeAttackboxState,
  encodeAttackboxState,
  terminalBasePath,
  terminalNetworkName,
} from '../src';

describe('attackbox keys and names', () => {
  it('builds the Redis keys and Docker names', () => {
    expect(ATTACKBOX_KEYS.target('abx')).toBe('attackbox:abx');
    expect(ATTACKBOX_KEYS.sessions('abx')).toBe('attackbox:abx:sessions');
    expect(ATTACKBOX_KEYS.active('abx')).toBe('attackbox:abx:active');
    expect(ATTACKBOX_KEYS.ticket('sid')).toBe('term:ticket:sid');
    expect(terminalNetworkName('t1')).toBe('fh-term-t1');
    expect(attackboxContainerName('abx')).toBe('fh-abx-abx');
    expect(terminalBasePath('abx')).toBe('/terminal/abx');
  });
});

describe('attackbox state codec', () => {
  const team = '11111111-1111-4111-8111-111111111111';

  it('round-trips through encode/decode', () => {
    const exp = new Date('2026-01-01T00:00:00.000Z');
    const decoded = decodeAttackboxState(encodeAttackboxState('RUNNING', exp, team));
    expect(decoded).toEqual({ s: 'RUNNING', e: exp.getTime(), t: team });
  });

  it('returns null for empty, malformed or invalid payloads', () => {
    expect(decodeAttackboxState(null)).toBeNull();
    expect(decodeAttackboxState(undefined)).toBeNull();
    expect(decodeAttackboxState('not json')).toBeNull();
    expect(decodeAttackboxState(JSON.stringify({ s: 'BOGUS', e: 1, t: team }))).toBeNull();
  });
});

describe('AttackboxTarget', () => {
  it('requires a strong ttyd password and a valid ip/port', () => {
    const ok = AttackboxTarget.safeParse({
      teamId: '11111111-1111-4111-8111-111111111111',
      ip: '172.30.0.2',
      port: 7681,
      user: 'hacker',
      password: 'x'.repeat(16),
    });
    expect(ok.success).toBe(true);
    expect(
      AttackboxTarget.safeParse({
        teamId: '11111111-1111-4111-8111-111111111111',
        ip: 'nope',
        port: 7681,
        user: 'hacker',
        password: 'short',
      }).success,
    ).toBe(false);
  });
});
