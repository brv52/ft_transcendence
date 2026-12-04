import { describe, expect, it, vi } from 'vitest';
import { json } from '@/test/utils';
import { Session } from './session';

describe('Session', () => {
  it('refresh is single-flight: concurrent callers share one request', async () => {
    let resolve!: (r: Response) => void;
    const fetchImpl = vi.fn(() => new Promise<Response>((r) => (resolve = r)));
    const s = new Session(fetchImpl as unknown as typeof fetch);
    const a = s.refresh();
    const b = s.refresh();
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    resolve(json(200, { accessToken: 'tok' }));
    expect(await a).toBe('tok');
    expect(await b).toBe('tok');
    expect(s.accessToken).toBe('tok');
    // Once settled, the next refresh is a new request.
    const fetch2 = fetchImpl.mockResolvedValueOnce(json(200, { accessToken: 'tok2' }));
    expect(await s.refresh()).toBe('tok2');
    expect(fetch2).toHaveBeenCalledTimes(2);
  });

  it('sends the CSRF header with the cookie and clears the token on a rejected refresh', async () => {
    const fetchImpl = vi
      .fn()
      .mockResolvedValue(json(401, { statusCode: 401, error: 'x', message: 'x' }));
    const s = new Session(fetchImpl);
    s.set('old');
    const seen: (string | null)[] = [];
    s.subscribe((t) => seen.push(t));
    expect(await s.refresh()).toBeNull();
    expect(s.accessToken).toBeNull();
    expect(seen).toEqual([null]);
    const [url, init] = fetchImpl.mock.calls[0]!;
    expect(url).toBe('/api/v1/auth/refresh');
    expect(init).toMatchObject({
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'X-Requested-With': 'flaghub' },
    });
  });

  it('treats 204 (no refresh cookie) as a guest without parsing a body', async () => {
    const s = new Session(vi.fn().mockResolvedValue(new Response(null, { status: 204 })));
    s.set('stale');
    expect(await s.refresh()).toBeNull();
    expect(s.accessToken).toBeNull();
  });

  it('a rate-limited refresh waits for Retry-After once and keeps the session', async () => {
    vi.useFakeTimers();
    try {
      const limited = () => new Response(null, { status: 429, headers: { 'Retry-After': '2' } });
      const fetchImpl = vi
        .fn()
        .mockResolvedValueOnce(limited())
        .mockResolvedValueOnce(json(200, { accessToken: 'fresh' }));
      const s = new Session(fetchImpl);
      const p = s.refresh();
      await vi.advanceTimersByTimeAsync(2000);
      expect(await p).toBe('fresh');
      expect(fetchImpl).toHaveBeenCalledTimes(2);

      // Still limited after the wait, or a long window: keep the token, report "not now".
      fetchImpl.mockResolvedValueOnce(limited()).mockResolvedValueOnce(limited());
      const q = s.refresh();
      await vi.advanceTimersByTimeAsync(2000);
      expect(await q).toBeNull();
      expect(s.accessToken).toBe('fresh');
      fetchImpl.mockResolvedValueOnce(
        new Response(null, { status: 429, headers: { 'Retry-After': '60' } }),
      );
      expect(await s.refresh()).toBeNull();
      expect(fetchImpl).toHaveBeenCalledTimes(5);
      expect(s.accessToken).toBe('fresh');
    } finally {
      vi.useRealTimers();
    }
  });

  it('a 5xx refresh keeps the session', async () => {
    const s = new Session(vi.fn().mockResolvedValue(json(503, { message: 'down' })));
    s.set('kept');
    expect(await s.refresh()).toBeNull();
    expect(s.accessToken).toBe('kept');
  });

  it('keeps the current token on a network error', async () => {
    const s = new Session(vi.fn().mockRejectedValue(new TypeError('offline')));
    s.set('kept');
    expect(await s.refresh()).toBeNull();
    expect(s.accessToken).toBe('kept');
  });

  it('notifies subscribers only on change and supports unsubscribe', () => {
    const s = new Session(vi.fn());
    const fn = vi.fn();
    const off = s.subscribe(fn);
    s.set('a');
    s.set('a');
    off();
    s.set('b');
    expect(fn).toHaveBeenCalledTimes(1);
  });
});
