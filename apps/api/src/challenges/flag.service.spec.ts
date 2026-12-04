import { createHmac } from 'node:crypto';
import type { AppSecrets } from '../secrets/secrets.types';
import {
  compileFlagRegex,
  type FlagChallenge,
  type FlagRule,
  FlagService,
  isValidFlagRegex,
  safeEqual,
} from './flag.service';

const KEY = 'k'.repeat(64);
const svc = new FlagService({ flagHmacKey: KEY } as AppSecrets);
const ch: FlagChallenge = { id: 'c1', slug: 'web-sqli-login', flagPrefix: 'FLAG' };
const rule = (r: Partial<FlagRule>): FlagRule => ({
  name: 'flag',
  type: 'STATIC',
  hash: null,
  regex: null,
  ...r,
});

describe('FlagService', () => {
  describe('STATIC', () => {
    const f = rule({ hash: svc.hashStatic('FLAG{s3cret}') });
    it('accepts the exact flag (surrounding whitespace trimmed)', () => {
      expect(svc.matches(ch, f, 'FLAG{s3cret}', 't')).toBe(true);
      expect(svc.matches(ch, f, '  FLAG{s3cret}\n', 't')).toBe(true);
    });
    it('is case-sensitive and rejects near misses, empty and oversized input', () => {
      expect(svc.matches(ch, f, 'flag{s3cret}', 't')).toBe(false);
      expect(svc.matches(ch, f, 'FLAG{s3cret} x', 't')).toBe(false);
      expect(svc.matches(ch, f, '   ', 't')).toBe(false);
      expect(svc.matches(ch, f, 'F'.repeat(300), 't')).toBe(false);
    });
    it('stores an HMAC, not the flag, and depends on the key', () => {
      expect(f.hash).toMatch(/^[0-9a-f]{64}$/);
      const other = new FlagService({ flagHmacKey: 'x'.repeat(64) } as AppSecrets);
      expect(other.matches(ch, f, 'FLAG{s3cret}', 't')).toBe(false);
    });
    it('fails closed without a stored hash', () => {
      expect(svc.matches(ch, rule({}), 'FLAG{x}', 't')).toBe(false);
    });
  });

  describe('REGEX', () => {
    const f = rule({ type: 'REGEX', regex: '^FLAG\\{[a-z]{4,8}\\}$' });
    it('matches with RE2', () => {
      expect(svc.matches(ch, f, 'FLAG{abcd}', 't')).toBe(true);
      expect(svc.matches(ch, f, 'FLAG{ab}', 't')).toBe(false);
      expect(svc.matches(ch, f, 'xFLAG{abcd}', 't')).toBe(false);
    });
    it('is immune to catastrophic backtracking', () => {
      const t0 = Date.now();
      expect(svc.matches(ch, { ...f, regex: '^(a+)+$' }, `${'a'.repeat(40)}!`, 't')).toBe(false);
      expect(Date.now() - t0).toBeLessThan(200);
    });
    it('rejects patterns RE2 cannot run and fails closed on them', () => {
      expect(isValidFlagRegex('^FLAG\\{.+\\}$')).toBe(true);
      expect(isValidFlagRegex('(a)\\1')).toBe(false);
      expect(isValidFlagRegex('(?=x)')).toBe(false);
      expect(isValidFlagRegex('[')).toBe(false);
      expect(svc.matches(ch, { ...f, regex: '(a)\\1' }, 'aa', 't')).toBe(false);
      expect(svc.matches(ch, { ...f, regex: null }, 'x', 't')).toBe(false);
      expect(compileFlagRegex('a').test('a')).toBe(true);
    });
  });

  describe('DYNAMIC', () => {
    const f = rule({ type: 'DYNAMIC', envVar: 'FLAG' });
    it('keeps the exact v1 derivation for the flag named "flag"', () => {
      const tag = createHmac('sha256', KEY).update('c1:team-1').digest('base64url').slice(0, 24);
      expect(svc.dynamicFlag(ch, 'flag', 'team-1')).toBe(`FLAG{web_sqli_login_${tag}}`);
    });
    it('derives per (challenge, flag, team) and names the flag in the value', () => {
      const user = svc.dynamicFlag(ch, 'user', 'team-1');
      expect(user).toMatch(/^FLAG\{web_sqli_login_user_[A-Za-z0-9_-]{24}\}$/);
      expect(svc.dynamicFlag(ch, 'user', 'team-1')).toBe(user);
      expect(svc.dynamicFlag(ch, 'root', 'team-1')).not.toBe(user);
      expect(svc.dynamicFlag(ch, 'user', 'team-2')).not.toBe(user);
      expect(svc.dynamicFlag({ ...ch, id: 'c2' }, 'user', 'team-1')).not.toBe(user);
    });
    it("accepts only the submitting team's flag of the right name", () => {
      expect(svc.matches(ch, f, svc.dynamicFlag(ch, 'flag', 'team-1'), 'team-1')).toBe(true);
      expect(svc.matches(ch, f, svc.dynamicFlag(ch, 'flag', 'team-2'), 'team-1')).toBe(false);
      const root = rule({ name: 'root', type: 'DYNAMIC', envVar: 'FLAG_ROOT' });
      expect(svc.matches(ch, root, svc.dynamicFlag(ch, 'user', 'team-1'), 'team-1')).toBe(false);
    });
    it('recognizes the shape and finds the owner team among candidates', () => {
      const foreign = svc.dynamicFlag(ch, 'flag', 'team-2');
      expect(svc.looksLikeDynamicFlag(ch, 'flag', foreign)).toBe(true);
      expect(svc.looksLikeDynamicFlag(ch, 'flag', 'FLAG{web_sqli_login_short}')).toBe(false);
      expect(
        svc.looksLikeDynamicFlag(ch, 'flag', 'FLAG{other_slug_aaaaaaaaaaaaaaaaaaaaaaaa}'),
      ).toBe(false);
      const root = svc.dynamicFlag(ch, 'root', 'team-2');
      expect(svc.looksLikeDynamicFlag(ch, 'root', root)).toBe(true);
      expect(svc.looksLikeDynamicFlag(ch, 'flag', root)).toBe(false);
      expect(svc.ownerOfDynamicFlag(ch, 'flag', foreign, ['team-1', 'team-2', 'team-3'])).toBe(
        'team-2',
      );
      expect(svc.ownerOfDynamicFlag(ch, 'flag', foreign, ['team-1'])).toBeNull();
      expect(svc.ownerOfDynamicFlag(ch, 'root', foreign, ['team-2'])).toBeNull();
    });
    it('honours a custom prefix', () => {
      expect(svc.dynamicFlag({ ...ch, flagPrefix: 'CTF' }, 'flag', 't')).toMatch(/^CTF\{/);
    });
  });

  it('flagEnv injects every dynamic flag under its env var only', () => {
    const env = svc.flagEnv(
      ch,
      [
        rule({ name: 'user', type: 'DYNAMIC', envVar: 'FLAG_USER' }),
        rule({ name: 'root', type: 'DYNAMIC', envVar: 'FLAG_ROOT' }),
        rule({ name: 'bonus', hash: 'x' }),
        rule({ name: 'broken', type: 'DYNAMIC', envVar: null }),
      ],
      'team-1',
    );
    expect(env).toEqual({
      FLAG_USER: svc.dynamicFlag(ch, 'user', 'team-1'),
      FLAG_ROOT: svc.dynamicFlag(ch, 'root', 'team-1'),
    });
  });

  it('firstMatch returns the first matching flag in order, or null', () => {
    const flags = [
      rule({ name: 'a', type: 'REGEX', regex: '^FLAG\\{a.*\\}$' }),
      rule({ name: 'b', type: 'REGEX', regex: '^FLAG\\{.*\\}$' }),
    ];
    expect(svc.firstMatch(ch, flags, 'FLAG{abc}', 't')?.name).toBe('a');
    expect(svc.firstMatch(ch, flags, 'FLAG{xyz}', 't')?.name).toBe('b');
    expect(svc.firstMatch(ch, flags, 'nope', 't')).toBeNull();
    expect(svc.firstMatch(ch, [], 'FLAG{x}', 't')).toBeNull();
  });

  it('fails closed for an unknown flag type', () => {
    expect(svc.matches(ch, rule({ type: 'NOPE' as never }), 'x', 't')).toBe(false);
  });

  it('submission hashes are keyed and stable', () => {
    expect(svc.submissionHash(' a ')).toBe(svc.submissionHash('a'));
    expect(svc.submissionHash('a')).not.toBe(svc.hmac('a'));
  });

  it('safeEqual compares in constant time and handles length mismatch', () => {
    expect(safeEqual('abc', 'abc')).toBe(true);
    expect(safeEqual('abc', 'abd')).toBe(false);
    expect(safeEqual('abc', 'abcd')).toBe(false);
  });
});
