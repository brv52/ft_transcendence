import { AUTH, isApiError } from '@flaghub/shared';
import { ApiError, buildUrl } from './api';
import { type Session, session as defaultSession } from './session';

export interface UploadOptions {
  method?: 'POST' | 'PUT';
  onProgress?: (fraction: number) => void;
  signal?: AbortSignal;
  session?: Session;
}

function parse(text: string): unknown {
  try {
    return text ? JSON.parse(text) : undefined;
  } catch {
    return undefined;
  }
}

function sendOnce(
  path: string,
  file: File,
  token: string | null,
  opts: UploadOptions,
): Promise<{ status: number; data: unknown; statusText: string }> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open(opts.method ?? 'POST', buildUrl(path));
    xhr.setRequestHeader('Accept', 'application/json');
    xhr.setRequestHeader(AUTH.csrfHeader, AUTH.csrfHeaderValue);
    if (token) xhr.setRequestHeader('Authorization', `Bearer ${token}`);
    xhr.withCredentials = true;
    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable && e.total > 0) opts.onProgress?.(e.loaded / e.total);
    };
    xhr.onload = () =>
      resolve({ status: xhr.status, data: parse(xhr.responseText), statusText: xhr.statusText });
    xhr.onerror = () => reject(new ApiError(0, 'Network error — check your connection.'));
    xhr.onabort = () => reject(new DOMException('Upload cancelled', 'AbortError'));
    if (opts.signal) {
      if (opts.signal.aborted) return xhr.abort();
      opts.signal.addEventListener('abort', () => xhr.abort(), { once: true });
    }
    const body = new FormData();
    body.append('file', file);
    xhr.send(body);
  });
}

/**
 * Multipart upload with progress (fetch cannot report upload progress). Same contract as the
 * API client: bearer token + CSRF header, one silent refresh on 401, failures as ApiError.
 */
export async function uploadFile<T>(
  path: string,
  file: File,
  opts: UploadOptions = {},
): Promise<T> {
  const session = opts.session ?? defaultSession;
  let res = await sendOnce(path, file, session.accessToken, opts);
  if (res.status === 401) {
    const fresh = await session.refresh();
    if (fresh) res = await sendOnce(path, file, fresh, opts);
  }
  if (res.status >= 200 && res.status < 300) {
    opts.onProgress?.(1);
    return res.data as T;
  }
  if (isApiError(res.data))
    throw new ApiError(res.status, res.data.message, res.data.code, res.data.details);
  if (res.status === 413) throw new ApiError(413, 'File is too large.');
  throw new ApiError(res.status, res.statusText || 'Upload failed');
}
