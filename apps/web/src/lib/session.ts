import { AUTH, type RefreshResponse } from '@flaghub/shared';

export const API_BASE = '/api/v1';

type Listener = (token: string | null) => void;

/**
 * Holds the access token in memory only (§15.3); the refresh token is an httpOnly cookie the
 * browser sends to /api/v1/auth. `refresh()` is single-flight: concurrent 401s, the boot check and
 * the socket all share one request, so a rotated refresh token is never replayed.
 */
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

  private async doRefresh(): Promise<string | null> {
    try {
      const res = await this.fetchImpl(`${API_BASE}/auth/refresh`, {
        method: 'POST',
        credentials: 'same-origin',
        headers: { [AUTH.csrfHeader]: AUTH.csrfHeaderValue, Accept: 'application/json' },
      });
      if (!res.ok) {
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
