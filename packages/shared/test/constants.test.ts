import { describe, expect, it } from 'vitest';
import {
  ACHIEVEMENTS,
  categoryMasterAchievement,
  FILE_RULES,
  fileExtension,
  INLINE_MIMES,
  isApiError,
  preflightFile,
  sanitizeFilename,
  WS_ROOMS,
} from '../src';

describe('file helpers', () => {
  it('fileExtension handles paths, dotfiles and case', () => {
    expect(fileExtension('a/b/c.TXT')).toBe('txt');
    expect(fileExtension('C:\\x\\y.tar.gz')).toBe('gz');
    expect(fileExtension('.bashrc')).toBe('');
    expect(fileExtension('noext')).toBe('');
    expect(fileExtension('')).toBe('');
  });

  it('preflightFile enforces size, emptiness and type', () => {
    expect(preflightFile('USER_AVATAR', { name: 'a.png', size: 10, type: 'image/png' })).toEqual({
      ok: true,
    });
    expect(preflightFile('USER_AVATAR', { name: 'a.png', size: 0, type: 'image/png' })).toEqual({
      ok: false,
      reason: 'EMPTY',
    });
    expect(
      preflightFile('USER_AVATAR', {
        name: 'a.png',
        size: FILE_RULES.USER_AVATAR.maxBytes + 1,
        type: 'image/png',
      }),
    ).toEqual({ ok: false, reason: 'TOO_LARGE' });
    expect(preflightFile('USER_AVATAR', { name: 'a.gif', size: 10, type: 'image/gif' })).toEqual({
      ok: false,
      reason: 'TYPE_NOT_ALLOWED',
    });
    expect(preflightFile('USER_AVATAR', { name: 'a.png', size: 10 })).toEqual({
      ok: false,
      reason: 'TYPE_NOT_ALLOWED',
    });
  });

  it('accepts text attachments by extension (no magic bytes)', () => {
    expect(preflightFile('CHALLENGE_ATTACHMENT', { name: 'solve.py', size: 10, type: '' })).toEqual(
      { ok: true },
    );
    expect(preflightFile('USER_AVATAR', { name: 'solve.py', size: 10, type: '' }).ok).toBe(false);
  });

  it('attachment limit is 50 MB, avatars 2 MB', () => {
    expect(FILE_RULES.CHALLENGE_ATTACHMENT.maxBytes).toBe(50 * 1024 * 1024);
    expect(FILE_RULES.TEAM_AVATAR.maxBytes).toBe(2 * 1024 * 1024);
    expect(INLINE_MIMES).toContain('text/plain');
    expect(INLINE_MIMES).not.toContain('application/pdf');
  });

  it('sanitizeFilename strips paths, control chars and quotes', () => {
    expect(sanitizeFilename('../../etc/passwd')).toBe('passwd');
    expect(sanitizeFilename('a"b<c>.txt')).toBe('abc.txt');
    expect(sanitizeFilename('evil\r\nX-Header: 1.txt')).toBe('evilX-Header 1.txt');
    expect(sanitizeFilename('...hidden')).toBe('hidden');
    expect(sanitizeFilename('')).toBe('file');
    expect(sanitizeFilename('dir/', 'fallback')).toBe('fallback');
    expect(sanitizeFilename('x'.repeat(300))).toHaveLength(255);
  });
});

describe('isApiError', () => {
  it('detects the error envelope', () => {
    expect(isApiError({ statusCode: 400, error: 'Bad Request', message: 'x' })).toBe(true);
    expect(isApiError({ statusCode: '400', error: 'x', message: 'x' })).toBe(false);
    expect(isApiError(null)).toBe(false);
    expect(isApiError('error')).toBe(false);
  });
});

describe('achievements', () => {
  it('has unique codes and the 13 static entries from the spec', () => {
    const codes = ACHIEVEMENTS.map((a) => a.code);
    expect(new Set(codes).size).toBe(codes.length);
    expect(codes).toHaveLength(13);
    expect(codes).toEqual(
      expect.arrayContaining(['FIRST_BLOOD', 'USER_OWN', 'ROOT_OWN', 'FULL_PWN', 'PIVOT']),
    );
  });
  it('builds category master achievements with safe codes', () => {
    const a = categoryMasterAchievement({ slug: 'web-2', name: 'Web' });
    expect(a).toMatchObject({
      code: 'CATEGORY_MASTER_WEB_2',
      name: 'Web Master',
      tier: 'gold',
      xpReward: 150,
    });
  });
});

describe('WS rooms', () => {
  it('formats room names', () => {
    expect(WS_ROOMS.user('u1')).toBe('user:u1');
    expect(WS_ROOMS.team('t1')).toBe('team:t1');
    expect(WS_ROOMS.admins).toBe('role:admin');
  });
});
