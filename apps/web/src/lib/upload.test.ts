import { AUTH } from '@flaghub/shared';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { apiError } from '@/test/utils';
import { installFakeXhr, pngFile } from '@/test/xhr';
import { ApiError } from './api';
import { Session } from './session';
import { uploadFile } from './upload';
import { acceptAttr, acceptLabel, preflightMessage } from './upload-rules';

function session(token: string | null, refreshed: string | null = null) {
  const s = new Session(vi.fn());
  s.set(token);
  vi.spyOn(s, 'refresh').mockResolvedValue(refreshed);
  return s;
}

describe('uploadFile', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('sends multipart with auth + CSRF headers and reports progress', async () => {
    const X = installFakeXhr(() => ({ status: 200, body: { avatarUrl: '/api/v1/files/x' } }));
    const onProgress = vi.fn();
    const r = await uploadFile('/users/me/avatar', pngFile(), {
      method: 'PUT',
      onProgress,
      session: session('t1'),
    });
    expect(r).toEqual({ avatarUrl: '/api/v1/files/x' });
    const req = X.requests[0]!;
    expect(req.method).toBe('PUT');
    expect(req.url).toBe('/api/v1/users/me/avatar');
    expect(req.headers.Authorization).toBe('Bearer t1');
    expect(req.headers[AUTH.csrfHeader]).toBe(AUTH.csrfHeaderValue);
    expect((req.body!.get('file') as File).name).toBe('me.png');
    expect(onProgress.mock.calls.map((c) => c[0])).toEqual([0.5, 1]);
  });

  it('refreshes once on 401 and retries with the new token', async () => {
    const X = installFakeXhr((req) =>
      req.headers.Authorization === 'Bearer new'
        ? { status: 201, body: { id: 'f' } }
        : { status: 401 },
    );
    const s = session('old', 'new');
    await expect(uploadFile('/x', pngFile(), { session: s })).resolves.toEqual({ id: 'f' });
    expect(X.requests).toHaveLength(2);
    expect(X.requests[0]!.method).toBe('POST');
  });

  it('a failed refresh surfaces the 401 as an ApiError', async () => {
    installFakeXhr(() => ({ status: 401, body: apiError(401, 'Log in again') }));
    await expect(
      uploadFile('/x', pngFile(), { session: session(null, null) }),
    ).rejects.toMatchObject({ status: 401, message: 'Log in again' });
  });

  it('maps API errors, bare 413s, other failures and network errors', async () => {
    installFakeXhr(() => ({ status: 400, body: apiError(400, 'Bad image') }));
    await expect(uploadFile('/x', pngFile(), { session: session('t') })).rejects.toMatchObject({
      status: 400,
      message: 'Bad image',
    });
    installFakeXhr(() => ({ status: 413, body: '<html>too big</html>' }));
    await expect(uploadFile('/x', pngFile(), { session: session('t') })).rejects.toMatchObject({
      status: 413,
      message: 'File is too large.',
    });
    installFakeXhr(() => ({ status: 502, statusText: 'Bad Gateway' }));
    await expect(uploadFile('/x', pngFile(), { session: session('t') })).rejects.toMatchObject({
      message: 'Bad Gateway',
    });
    installFakeXhr(() => ({ status: 500 }));
    await expect(uploadFile('/x', pngFile(), { session: session('t') })).rejects.toMatchObject({
      message: 'Upload failed',
    });
    installFakeXhr(() => 'network-error');
    const err = await uploadFile('/x', pngFile(), { session: session('t') }).catch(
      (e: unknown) => e,
    );
    expect(err).toBeInstanceOf(ApiError);
    expect((err as ApiError).status).toBe(0);
  });

  it('can be cancelled, before or during the upload', async () => {
    installFakeXhr(() => 'hold');
    const ctrl = new AbortController();
    const p = uploadFile('/x', pngFile(), { session: session('t'), signal: ctrl.signal });
    ctrl.abort();
    await expect(p).rejects.toMatchObject({ name: 'AbortError' });
    const pre = new AbortController();
    pre.abort();
    await expect(
      uploadFile('/x', pngFile(), { session: session('t'), signal: pre.signal }),
    ).rejects.toMatchObject({ name: 'AbortError' });
  });

  it('ignores non-computable progress events', async () => {
    const X = installFakeXhr(() => 'hold');
    const onProgress = vi.fn();
    const p = uploadFile('/x', pngFile(), { session: session('t'), onProgress });
    await Promise.resolve();
    const xhr = X.requests[0]!.xhr;
    xhr.upload.onprogress?.({ lengthComputable: false, loaded: 1, total: 0 });
    expect(onProgress).not.toHaveBeenCalled();
    xhr.respond(204);
    await expect(p).resolves.toBeUndefined();
  });
});

describe('upload rules', () => {
  it('explains rejections with the shared limits', () => {
    expect(preflightMessage('USER_AVATAR', pngFile('a.png', 0))).toBe('This file is empty.');
    expect(preflightMessage('USER_AVATAR', pngFile('a.png', 3 * 1024 * 1024))).toBe(
      'This file is too large (max 2.0 MB).',
    );
    expect(preflightMessage('USER_AVATAR', new File(['x'], 'a.gif', { type: 'image/gif' }))).toBe(
      'This file type is not allowed. Allowed: PNG, JPG, WEBP.',
    );
    expect(preflightMessage('USER_AVATAR', pngFile())).toBeNull();
    expect(preflightMessage('CHALLENGE_ATTACHMENT', new File(['x'], 'solve.py'))).toBeNull();
  });

  it('builds accept attributes and labels', () => {
    expect(acceptAttr('TEAM_AVATAR')).toBe('image/png,image/jpeg,image/webp');
    expect(acceptAttr('CHALLENGE_ATTACHMENT')).toContain('.py');
    expect(acceptLabel('CHALLENGE_ATTACHMENT')).toContain('TXT');
  });
});
