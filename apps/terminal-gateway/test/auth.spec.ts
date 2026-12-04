import { createHmac } from 'node:crypto';
import { AuthError, cookieName, CookieSigner, readCookie, verifyTicket } from '../src/auth';
import { ABX, OTHER_ABX, SECRET, TEAM, ticket, USER } from './helpers';

const key = new TextEncoder().encode(SECRET);

describe('verifyTicket', () => {
  it('returns the claims of a valid ticket', async () => {
    await expect(verifyTicket(await ticket({ sid: 'a'.repeat(32) }), key, ABX)).resolves.toEqual({
      sub: USER,
      tid: TEAM,
      abx: ABX,
      sid: 'a'.repeat(32),
    });
  });
  it('tells expired from invalid and from another box', async () => {
    const expired = await ticket({}, { exp: Math.floor(Date.now() / 1000) - 1 });
    await expect(verifyTicket(expired, key, ABX)).rejects.toMatchObject({ reason: 'expired' });
    await expect(verifyTicket('x', key, ABX)).rejects.toMatchObject({ reason: 'invalid' });
    await expect(verifyTicket(await ticket(), key, OTHER_ABX)).rejects.toMatchObject({
      reason: 'mismatch',
    });
    await expect(verifyTicket(await ticket({ abx: 'nope' }), key, ABX)).rejects.toBeInstanceOf(
      AuthError,
    );
  });
});

describe('CookieSigner', () => {
  const s = new CookieSigner(SECRET);
  const claims = { sub: USER, tid: TEAM, abx: ABX, exp: 2000 };

  it('round-trips and checks box and expiry', () => {
    const v = s.sign(claims);
    expect(s.verify(v, ABX, 1000)).toEqual(claims);
    expect(() => s.verify(v, OTHER_ABX, 1000)).toThrow('mismatch');
    expect(() => s.verify(v, ABX, 2000)).toThrow('expired');
  });

  it('refuses tampering, other keys and garbage', () => {
    const v = s.sign(claims);
    const [body, mac] = v.split('.');
    const evil = Buffer.from(JSON.stringify({ ...claims, tid: 'x' })).toString('base64url');
    expect(() => s.verify(`${evil}.${mac}`, ABX, 1000)).toThrow('invalid');
    expect(() => new CookieSigner('y'.repeat(48)).verify(v, ABX, 1000)).toThrow('invalid');
    expect(() => s.verify(`${body}.${mac}.x`, ABX, 1000)).toThrow('invalid');
    expect(() => s.verify('nodot', ABX, 1000)).toThrow('invalid');
    expect(() => s.verify(undefined, ABX, 1000)).toThrow('missing');
    expect(() => s.verify(`${body}.short`, ABX, 1000)).toThrow('invalid');
    // A correctly signed body that is not JSON.
    const raw = Buffer.from('not json').toString('base64url');
    const signed = s.sign(claims).split('.')[1];
    expect(() => s.verify(`${raw}.${signed}`, ABX, 1000)).toThrow('invalid');
  });

  it('a valid MAC over a non-JSON body is still refused', () => {
    // Reach the JSON.parse branch: sign arbitrary bytes with the same derived key.
    const k = createHmac('sha256', SECRET).update('flaghub:terminal-cookie').digest();
    const body = Buffer.from('{oops').toString('base64url');
    const mac = createHmac('sha256', k).update(body).digest('base64url');
    expect(() => s.verify(`${body}.${mac}`, ABX, 1000)).toThrow('invalid');
  });
});

describe('cookies', () => {
  it('names the cookie per box without dashes and parses headers', () => {
    expect(cookieName(ABX)).toBe(`fh_term_${ABX.replace(/-/g, '')}`);
    expect(readCookie('a=1; fh_term_x=abc.def ; b=2', 'fh_term_x')).toBe('abc.def');
    expect(readCookie('a=1', 'fh_term_x')).toBeUndefined();
    expect(readCookie(undefined, 'x')).toBeUndefined();
    expect(readCookie('=x; y', 'y')).toBeUndefined();
  });
});
