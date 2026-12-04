import type { AppSecrets } from '../secrets/secrets.types';
import {
  compileFlagRegex,
  type FlagConfig,
  FlagService,
  isValidFlagRegex,
  safeEqual,
} from './flag.service';

const svc = new FlagService({ flagHmacKey: 'k'.repeat(64) } as AppSecrets);
const base: FlagConfig = {
  id: 'c1',
  slug: 'web-sqli-login',
  flagType: 'STATIC',
  flagHash: null,
  flagRegex: null,
  flagPrefix: 'FLAG',
};

describe('FlagService', () => {
  describe('STATIC', () => {
    const ch = { ...base, flagHash: svc.hashStatic('FLAG{s3cret}') };
    it('accepts the exact flag (surrounding whitespace trimmed)', () => {
      expect(svc.check(ch, 'FLAG{s3cret}', 't')).toBe(true);
      expect(svc.check(ch, '  FLAG{s3cret}\n', 't')).toBe(true);
    });
    it('is case-sensitive and rejects near misses, empty and oversized input', () => {
      expect(svc.check(ch, 'flag{s3cret}', 't')).toBe(false);
      expect(svc.check(ch, 'FLAG{s3cret} x', 't')).toBe(false);
      expect(svc.check(ch, '   ', 't')).toBe(false);
      expect(svc.check(ch, 'F'.repeat(300), 't')).toBe(false);
    });
    it('stores an HMAC, not the flag, and depends on the key', () => {
      expect(ch.flagHash).toMatch(/^[0-9a-f]{64}$/);
      const other = new FlagService({ flagHmacKey: 'x'.repeat(64) } as AppSecrets);
      expect(other.check(ch, 'FLAG{s3cret}', 't')).toBe(false);
    });
    it('fails closed without a stored hash', () => {
      expect(svc.check(base, 'FLAG{x}', 't')).toBe(false);
    });
  });

  describe('REGEX', () => {
    const ch = { ...base, flagType: 'REGEX' as const, flagRegex: '^FLAG\\{[a-z]{4,8}\\}$' };
    it('matches with RE2', () => {
      expect(svc.check(ch, 'FLAG{abcd}', 't')).toBe(true);
      expect(svc.check(ch, 'FLAG{ab}', 't')).toBe(false);
      expect(svc.check(ch, 'xFLAG{abcd}', 't')).toBe(false);
    });
    it('is immune to catastrophic backtracking', () => {
      const evil = { ...ch, flagRegex: '^(a+)+$' };
      const t0 = Date.now();
      expect(svc.check(evil, `${'a'.repeat(40)}!`, 't')).toBe(false);
      expect(Date.now() - t0).toBeLessThan(200);
    });
    it('rejects patterns RE2 cannot run and fails closed on them', () => {
      expect(isValidFlagRegex('^FLAG\\{.+\\}$')).toBe(true);
      expect(isValidFlagRegex('(a)\\1')).toBe(false);
      expect(isValidFlagRegex('(?=x)')).toBe(false);
      expect(isValidFlagRegex('[')).toBe(false);
      expect(svc.check({ ...ch, flagRegex: '(a)\\1' }, 'aa', 't')).toBe(false);
      expect(svc.check({ ...ch, flagRegex: null }, 'x', 't')).toBe(false);
      expect(compileFlagRegex('a').test('a')).toBe(true);
    });
  });

  describe('DYNAMIC', () => {
    const ch = { ...base, flagType: 'DYNAMIC' as const };
    it('derives a per-team flag in the documented format', () => {
      const f = svc.dynamicFlag(ch, 'team-1');
      expect(f).toMatch(/^FLAG\{web_sqli_login_[A-Za-z0-9_-]{24}\}$/);
      expect(svc.dynamicFlag(ch, 'team-1')).toBe(f);
      expect(svc.dynamicFlag(ch, 'team-2')).not.toBe(f);
      expect(svc.dynamicFlag({ ...ch, id: 'c2' }, 'team-1')).not.toBe(f);
    });
    it("accepts only the submitting team's flag", () => {
      expect(svc.check(ch, svc.dynamicFlag(ch, 'team-1'), 'team-1')).toBe(true);
      expect(svc.check(ch, svc.dynamicFlag(ch, 'team-2'), 'team-1')).toBe(false);
    });
    it('recognizes the shape and finds the owner team among candidates', () => {
      const foreign = svc.dynamicFlag(ch, 'team-2');
      expect(svc.looksLikeDynamicFlag(ch, foreign)).toBe(true);
      expect(svc.looksLikeDynamicFlag(ch, 'FLAG{web_sqli_login_short}')).toBe(false);
      expect(svc.looksLikeDynamicFlag(ch, 'FLAG{other_slug_aaaaaaaaaaaaaaaaaaaaaaaa}')).toBe(false);
      expect(svc.ownerOfDynamicFlag(ch, foreign, ['team-1', 'team-2', 'team-3'])).toBe('team-2');
      expect(svc.ownerOfDynamicFlag(ch, foreign, ['team-1'])).toBeNull();
    });
    it('honours a custom prefix', () => {
      expect(svc.dynamicFlag({ ...ch, flagPrefix: 'CTF' }, 't')).toMatch(/^CTF\{/);
    });
  });

  it('fails closed for an unknown flag type', () => {
    expect(svc.check({ ...base, flagType: 'NOPE' as never }, 'x', 't')).toBe(false);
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
