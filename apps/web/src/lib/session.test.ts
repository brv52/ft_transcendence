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
