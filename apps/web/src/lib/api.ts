import { AUTH, type ErrorCode, isApiError } from '@flaghub/shared';
import { API_BASE, type Session, session as defaultSession } from './session';

export interface FieldIssue {
  path: (string | number)[];
  message: string;
}

/** A failed API call, carrying the server's machine-readable code and validation details. */
export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
    readonly code?: ErrorCode,
    readonly details?: unknown,
  ) {
    super(message);
    this.name = 'ApiError';
  }

  /** Field-level issues from a 400 (zod) response, when present. */
  get fieldIssues(): FieldIssue[] {
    if (!Array.isArray(this.details)) return [];
    return this.details.filter(
      (d): d is FieldIssue =>
        typeof d === 'object' &&
        d !== null &&
        Array.isArray((d as FieldIssue).path) &&
        typeof (d as FieldIssue).message === 'string',
    );
  }
}

export type Query = Record<string, string | number | boolean | null | undefined>;

export interface RequestOptions {
  body?: unknown;
  query?: Query;
  signal?: AbortSignal;
  /** Send the access token and retry once after a refresh on 401 (default true). */
  auth?: boolean;
}

/** Endpoints whose 401 means "bad credentials", never "token expired". */
const NO_REFRESH = [/^\/auth\/(login|register|refresh|logout|2fa\/verify)$/];

export function buildUrl(path: string, query?: Query): string {
  const qs = new URLSearchParams();
  for (const [k, v] of Object.entries(query ?? {})) {
    if (v !== undefined && v !== null && v !== '') qs.set(k, String(v));
  }
  const s = qs.toString();
  return `${API_BASE}${path}${s ? `?${s}` : ''}`;
}

/**
 * fetch wrapper (§15.3): JSON in/out, `Authorization` + CSRF header, silent refresh on 401 (no
 * console noise), errors as ApiError with the server's code and details.
 */
export function createApi(
  session: Session = defaultSession,
  fetchImpl: typeof fetch = (...a) => fetch(...a),
) {
  async function send(
    method: string,
    path: string,
    opts: RequestOptions,
    token: string | null,
  ): Promise<Response> {
    const headers: Record<string, string> = {
      Accept: 'application/json',
      [AUTH.csrfHeader]: AUTH.csrfHeaderValue,
    };
    let body: BodyInit | undefined;
    if (opts.body instanceof FormData) body = opts.body;
    else if (opts.body !== undefined) {
      headers['Content-Type'] = 'application/json';
      body = JSON.stringify(opts.body);
    }
    if (token) headers.Authorization = `Bearer ${token}`;
    return fetchImpl(buildUrl(path, opts.query), {
      method,
      headers,
      body,
      credentials: 'same-origin',
      signal: opts.signal,
    });
  }

  /** Sends with the token; on 401 refreshes once (single-flight) and retries. */
  async function authed(method: string, path: string, opts: RequestOptions): Promise<Response> {
    const auth = opts.auth ?? true;
    let res = await send(method, path, opts, auth ? session.accessToken : null);
    if (res.status === 401 && auth && !NO_REFRESH.some((r) => r.test(path))) {
      const fresh = await session.refresh();
      if (fresh) res = await send(method, path, opts, fresh);
    }
    return res;
  }

  async function failure(res: Response): Promise<ApiError> {
    const text = await res.text();
    let data: unknown;
    try {
      data = JSON.parse(text);
    } catch {
      data = undefined;
    }
    if (isApiError(data)) return new ApiError(res.status, data.message, data.code, data.details);
    return new ApiError(res.status, res.statusText || 'Request failed');
  }

  async function request<T>(method: string, path: string, opts: RequestOptions = {}): Promise<T> {
    const res = await authed(method, path, opts);
    if (res.status === 204) return undefined as T;
    if (!res.ok) throw await failure(res);
    const text = await res.text();
    let data: unknown = undefined;
    if (text) {
      try {
        data = JSON.parse(text);
      } catch {
        data = text;
      }
    }
    return data as T;
  }

  /**
   * Binary download with the same auth/refresh path (challenge attachments need the token, so a
   * plain link cannot fetch them). Accepts an API path or a `/api/v1/...` URL from a view.
   */
  async function blob(path: string, opts: Omit<RequestOptions, 'body'> = {}): Promise<Blob> {
    const rel = path.startsWith(API_BASE) ? path.slice(API_BASE.length) : path;
    const res = await authed('GET', rel, opts);
    if (!res.ok) throw await failure(res);
    return res.blob();
  }

  return {
    request,
    blob,
    get: <T>(path: string, opts?: Omit<RequestOptions, 'body'>) => request<T>('GET', path, opts),
    post: <T>(path: string, body?: unknown, opts?: RequestOptions) =>
      request<T>('POST', path, { ...opts, body }),
    patch: <T>(path: string, body?: unknown, opts?: RequestOptions) =>
      request<T>('PATCH', path, { ...opts, body }),
    put: <T>(path: string, body?: unknown, opts?: RequestOptions) =>
      request<T>('PUT', path, { ...opts, body }),
    delete: <T>(path: string, opts?: RequestOptions) => request<T>('DELETE', path, opts),
  };
}

export type Api = ReturnType<typeof createApi>;
export const api = createApi();

/** A user-facing message for any thrown value. */
export function errorMessage(err: unknown): string {
  if (err instanceof ApiError) {
    if (err.status === 429) return 'Too many requests — please wait a moment.';
    return err.message;
  }
  if (err instanceof Error && err.name === 'AbortError') return 'Request cancelled';
  return 'Something went wrong. Please try again.';
}
