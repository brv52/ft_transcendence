import { act, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { applyTheme, readTheme } from './theme';
import { formatDuration, useNow } from './time';
import { cn } from './utils';

describe('time', () => {
  afterEach(() => vi.useRealTimers());

  it('formatDuration pads, adds days and clamps negatives', () => {
    expect(formatDuration(5_000)).toBe('00:00:05');
    expect(formatDuration(3_723_000)).toBe('01:02:03');
    expect(formatDuration(90_061_000)).toBe('1d 01:01:01');
    expect(formatDuration(-1)).toBe('00:00:00');
  });

  it('useNow ticks', () => {
    vi.useFakeTimers({ now: 1000 });
    const { result } = renderHook(() => useNow(1000));
    expect(result.current).toBe(1000);
    act(() => vi.advanceTimersByTime(1000));
    expect(result.current).toBe(2000);
  });
});

describe('theme', () => {
  it('defaults to dark, remembers light, and survives broken storage', () => {
    localStorage.clear();
    expect(readTheme()).toBe('dark');
    applyTheme('light');
    expect(readTheme()).toBe('light');
    expect(document.documentElement.classList.contains('dark')).toBe(false);
    applyTheme('dark');
    expect(document.documentElement.classList.contains('dark')).toBe(true);
    const get = vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('denied');
    });
    const set = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('denied');
    });
    expect(readTheme()).toBe('dark');
    expect(() => applyTheme('light')).not.toThrow();
    get.mockRestore();
    set.mockRestore();
  });
});

describe('cn', () => {
  it('merges tailwind classes', () => {
    expect(cn('px-2', false, 'px-4')).toBe('px-4');
  });
});
