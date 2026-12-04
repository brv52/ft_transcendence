import { describe, expect, it, vi } from 'vitest';
import { json } from '@/test/utils';
import { ApiError, buildUrl, createApi, errorMessage } from './api';
import { Session } from './session';

function setup(responses: Response[], token: string | null = 'tok') {
  const fetchImpl = vi.fn();
  for (const r of responses) fetchImpl.mockResolvedValueOnce(r);
  const session = new Session(vi.fn());
  session.set(token);
  const refresh = vi.spyOn(session, 'refresh');
  return { api: createApi(session, fetchImpl), fetchImpl, session, refresh };
}

describe('api client', () => {
  it('sends JSON with Authorization and the CSRF header', async () => {
    const { api, fetchImpl } = setup([json(200, { ok: 1 })]);
    expect(
      await api.post('/things', { a: 1 }, { query: { page: 2, q: '', x: undefined } }),
    ).toEqual({ ok: 1 });
    const [url, init] = fetchImpl.mock.calls[0]!;
    expect(url).toBe('/api/v1/things?page=2');
    expect(init.method).toBe('POST');
    expect(init.body).toBe('{"a":1}');
    expect(init.headers).toMatchObject({
      Authorization: 'Bearer tok',
      'Content-Type': 'application/json',
      'X-Requested-With': 'flaghub',
    });
  });

  it('sends FormData untouched and omits the token when auth is false', async () => {
    const { api, fetchImpl } = setup([json(200, {})]);
    const fd = new FormData();
    await api.post('/upload', fd, { auth: false });
    const init = fetchImpl.mock.calls[0]![1];
    expect(init.body).toBe(fd);
    expect(init.headers['Content-Type']).toBeUndefined();
    expect(init.headers.Authorization).toBeUndefined();
  });

  it('on 401 refreshes once and retries with the new token', async () => {
    const { api, fetchImpl, refresh } = setup([
      json(401, { statusCode: 401, error: 'U', message: 'Token expired' }),
      json(200, { v: 1 }),
    ]);
    refresh.mockResolvedValue('fresh');
    expect(await api.get('/me')).toEqual({ v: 1 });
    expect(refresh).toHaveBeenCalledTimes(1);
    expect(fetchImpl.mock.calls[1]![1].headers.Authorization).toBe('Bearer fresh');
  });

  it('gives up with the 401 when the refresh fails, and never refreshes for login', async () => {
    const { api, refresh } = setup([
      json(401, { statusCode: 401, error: 'U', message: 'Session revoked' }),
      json(401, {
        statusCode: 401,
        error: 'U',
        message: 'Invalid credentials',
        code: 'UNAUTHORIZED',
      }),
    ]);
    refresh.mockResolvedValue(null);
    await expect(api.get('/me')).rejects.toMatchObject({ status: 401, message: 'Session revoked' });
    await expect(api.post('/auth/login', {})).rejects.toMatchObject({
      status: 401,
      code: 'UNAUTHORIZED',
    });
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it('parses error envelopes, non-JSON bodies and 204', async () => {
    const { api } = setup([
      json(400, {
        statusCode: 400,
        error: 'Bad',
        message: 'Invalid',
        code: 'VALIDATION_ERROR',
        details: [{ path: ['name'], message: 'Too short' }, { junk: 1 }],
      }),
      new Response('gateway down', { status: 502, statusText: 'Bad Gateway' }),
      new Response(null, { status: 204 }),
      new Response('plain', { status: 200 }),
    ]);
    const err = (await api.post('/x').catch((e: unknown) => e)) as ApiError;
    expect(err).toBeInstanceOf(ApiError);
    expect(err.code).toBe('VALIDATION_ERROR');
    expect(err.fieldIssues).toEqual([{ path: ['name'], message: 'Too short' }]);
    await expect(api.get('/y')).rejects.toMatchObject({ status: 502, message: 'Bad Gateway' });
    expect(await api.delete('/z')).toBeUndefined();
    expect(await api.get('/w')).toBe('plain');
  });

  it('patch and put use their methods', async () => {
    const { api, fetchImpl } = setup([json(200, {}), json(200, {})]);
    await api.patch('/a', { x: 1 });
    await api.put('/b');
    expect(fetchImpl.mock.calls.map((c) => c[1].method)).toEqual(['PATCH', 'PUT']);
  });

  it('buildUrl and errorMessage', () => {
    expect(buildUrl('/a', { b: true, c: null })).toBe('/api/v1/a?b=true');
    expect(errorMessage(new ApiError(429, 'x'))).toMatch(/Too many requests/);
    expect(errorMessage(new ApiError(409, 'Taken'))).toBe('Taken');
    expect(errorMessage(Object.assign(new Error('x'), { name: 'AbortError' }))).toBe(
      'Request cancelled',
    );
    expect(errorMessage('boom')).toMatch(/Something went wrong/);
    expect(new ApiError(400, 'x', undefined, 'not-an-array').fieldIssues).toEqual([]);
  });
});
