import { AUTH, type RefreshResponse } from '@flaghub/shared';

export const API_BASE = '/api/v1';

type Listener = (token: string | null) => void;

/**
 * Holds the access token in memory only (§15.3); the refresh token is an httpOnly cookie the
 * browser sends to /api/v1/auth. `refresh()` is single-flight: concurrent 401s, the boot check and
 * the socket all share one request, so a rotated refresh token is never replayed.
 */
/** Longest Retry-After a refresh waits for before giving up for now. */
const MAX_RETRY_WAIT_SEC = 10;

export class Session {
  private token: string | null = null;
  private inflight: Promise<string | null> | null = null;
  private readonly listeners = new Set<Listener>();

  constructor(private readonly fetchImpl: typeof fetch = (...a) => fetch(...a)) {}

  get accessToken(): string | null {
    return this.token;
  }

  set(token: string | null): void {
    if (token === this.token) return;
    this.token = token;
    for (const l of this.listeners) l(token);
  }

  subscribe(listener: Listener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  refresh(): Promise<string | null> {
    this.inflight ??= this.doRefresh().finally(() => {
      this.inflight = null;
    });
    return this.inflight;
  }

  private post(): Promise<Response> {
    return this.fetchImpl(`${API_BASE}/auth/refresh`, {
      method: 'POST',
      credentials: 'same-origin',
      headers: { [AUTH.csrfHeader]: AUTH.csrfHeaderValue, Accept: 'application/json' },
    });
  }

  private async doRefresh(): Promise<string | null> {
    try {
      let res = await this.post();
      // Rate limited: wait once for the window (when short) instead of logging the user out.
      if (res.status === 429) {
        const wait = Number(res.headers.get('Retry-After'));
        if (!(wait > 0 && wait <= MAX_RETRY_WAIT_SEC)) return null;
        await new Promise((r) => setTimeout(r, wait * 1000));
        res = await this.post();
      }
      // 429/5xx say nothing about the session: keep the current token, like a network error.
      if (res.status === 429 || res.status >= 500) return null;
      // 204: no refresh cookie, i.e. a guest. 401/403: the cookie was rejected (and cleared).
      if (!res.ok || res.status === 204) {
        this.set(null);
        return null;
      }
      const body = (await res.json()) as RefreshResponse;
      this.set(body.accessToken);
      return body.accessToken;
    } catch {
      // Network error: keep whatever we had; callers treat null as "not authenticated now".
      return null;
    }
  }
}

export const session = new Session();
