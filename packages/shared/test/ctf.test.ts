import { describe, expect, it } from 'vitest';
import { ctfPhase, extendedExpiry, isCtfRunning, isScoreboardFrozen } from '../src';

const at = (iso: string) => new Date(iso);

describe('ctf window', () => {
  const win = { startsAt: '2026-01-01T10:00:00Z', endsAt: '2026-01-02T10:00:00Z' };

  it('is open when both bounds are null', () => {
    expect(ctfPhase({ startsAt: null, endsAt: null })).toBe('RUNNING');
  });

  it('respects the inclusive start and exclusive end', () => {
    expect(ctfPhase(win, at('2026-01-01T09:59:59Z'))).toBe('NOT_STARTED');
    expect(ctfPhase(win, at('2026-01-01T10:00:00Z'))).toBe('RUNNING');
    expect(ctfPhase(win, at('2026-01-02T09:59:59Z'))).toBe('RUNNING');
    expect(ctfPhase(win, at('2026-01-02T10:00:00Z'))).toBe('ENDED');
  });

  it('supports a single open bound', () => {
    expect(isCtfRunning({ startsAt: null, endsAt: win.endsAt }, at('2000-01-01T00:00:00Z'))).toBe(
      true,
    );
    expect(isCtfRunning({ startsAt: win.startsAt, endsAt: null }, at('2099-01-01T00:00:00Z'))).toBe(
      true,
    );
  });

  it('accepts Date objects', () => {
    expect(isCtfRunning({ startsAt: new Date(0), endsAt: new Date(10) }, new Date(5))).toBe(true);
  });

  it('freezes strictly after freezeAt', () => {
    const w = { ...win, freezeAt: '2026-01-02T08:00:00Z' };
    expect(isScoreboardFrozen(w, at('2026-01-02T08:00:00Z'))).toBe(false);
    expect(isScoreboardFrozen(w, at('2026-01-02T08:00:01Z'))).toBe(true);
    expect(isScoreboardFrozen(win)).toBe(false);
    expect(isScoreboardFrozen({ ...win, freezeAt: null })).toBe(false);
  });
});

describe('extendedExpiry', () => {
  const createdAt = at('2026-01-01T10:00:00Z');
  const base = { createdAt, ttlSec: 1800, maxTtlSec: 7200, windowSec: 600 };

  it('refuses when more than the window remains', () => {
    expect(
      extendedExpiry({
        ...base,
        expiresAt: at('2026-01-01T10:30:00Z'),
        now: at('2026-01-01T10:15:00Z'),
      }),
    ).toBeNull();
  });

  it('extends by ttl when inside the window', () => {
    const r = extendedExpiry({
      ...base,
      expiresAt: at('2026-01-01T10:30:00Z'),
      now: at('2026-01-01T10:25:00Z'),
    });
    expect(r?.toISOString()).toBe('2026-01-01T11:00:00.000Z');
  });

  it('allows extension exactly at the window boundary', () => {
    const r = extendedExpiry({
      ...base,
      expiresAt: at('2026-01-01T10:30:00Z'),
      now: at('2026-01-01T10:20:00Z'),
    });
    expect(r).not.toBeNull();
  });

  it('caps at createdAt + maxTtl', () => {
    const r = extendedExpiry({
      ...base,
      expiresAt: at('2026-01-01T11:50:00Z'),
      now: at('2026-01-01T11:45:00Z'),
    });
    expect(r?.toISOString()).toBe('2026-01-01T12:00:00.000Z');
  });

  it('refuses when already at the cap', () => {
    expect(
      extendedExpiry({
        ...base,
        expiresAt: at('2026-01-01T12:00:00Z'),
        now: at('2026-01-01T11:55:00Z'),
      }),
    ).toBeNull();
  });

  it('refuses when already expired', () => {
    expect(
      extendedExpiry({
        ...base,
        expiresAt: at('2026-01-01T10:30:00Z'),
        now: at('2026-01-01T10:30:00Z'),
      }),
    ).toBeNull();
  });
});
