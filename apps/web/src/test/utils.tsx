import { type ServerToClientEvents } from '@flaghub/shared';
import { QueryClient } from '@tanstack/react-query';
import { act, render } from '@testing-library/react';
import type React from 'react';
import {
  type Location,
  MemoryRouter,
  type NavigateFunction,
  type RouteObject,
  useLocation,
  useNavigate,
  useRoutes,
} from 'react-router-dom';
import { vi } from 'vitest';
import { Providers } from '@/app/App';
import { routes as appRoutes } from '@/app/routes';
import { session } from '@/lib/session';
import type { ClientSocket, SocketFactory } from '@/lib/socket';

export interface MockRoute {
  method?: string;
  path: string | RegExp;
  status?: number;
  body?: unknown;
  /** Dynamic response; return [status, body]. */
  reply?: (call: RecordedCall) => [number, unknown?] | Promise<[number, unknown?]>;
}

export interface RecordedCall {
  method: string;
  path: string;
  query: URLSearchParams;
  body: unknown;
  headers: Record<string, string>;
}

/**
 * Stubs global fetch with a route table (paths relative to /api/v1). Later routes win, so tests
 * can override the defaults. Unmatched calls answer 404 in the API's error shape.
 */
export function mockApi(routes: MockRoute[] = []) {
  const calls: RecordedCall[] = [];
  const table: MockRoute[] = [
    // A guest has no refresh cookie: the API answers 204.
    { method: 'POST', path: '/auth/refresh', status: 204 },
    { method: 'GET', path: '/ctf', body: ctfStatus() },
    { method: 'GET', path: '/scoreboard', body: [] },
    ...routes,
  ];
  const fn = vi.fn(async (input: RequestInfo | URL, init: RequestInit = {}) => {
    const url = new URL(String(input), 'http://localhost');
    const path = url.pathname.replace(/^\/api\/v1/, '');
    const method = (init.method ?? 'GET').toUpperCase();
    let body: unknown = undefined;
    if (typeof init.body === 'string') body = JSON.parse(init.body);
    else if (init.body instanceof FormData) body = init.body;
    const call: RecordedCall = {
      method,
      path,
      query: url.searchParams,
      body,
      headers: (init.headers ?? {}) as Record<string, string>,
    };
    calls.push(call);
    const route = [...table]
      .reverse()
      .find(
        (r) =>
          (r.method ?? 'GET') === method &&
          (typeof r.path === 'string' ? r.path === path : r.path.test(path)),
      );
    if (!route)
      return json(404, {
        statusCode: 404,
        error: 'Not Found',
        message: `No mock for ${method} ${path}`,
      });
    const [status, payload] = route.reply
      ? await route.reply(call)
      : [route.status ?? 200, route.body];
    return status === 204 ? new Response(null, { status }) : json(status, payload);
  });
  vi.stubGlobal('fetch', fn);
  return {
    fn,
    calls,
    use: (...more: MockRoute[]) => table.push(...more),
    callsTo: (method: string, path: string) =>
      calls.filter((c) => c.method === method && c.path === path),
  };
}

export function json(status: number, body: unknown): Response {
  return new Response(body === undefined ? null : JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

export const apiError = (status: number, message: string, extra: Record<string, unknown> = {}) => ({
  statusCode: status,
  error: 'Error',
  message,
  ...extra,
});

export function ctfStatus(over: Record<string, unknown> = {}) {
  return {
    name: 'Test CTF',
    startsAt: null,
    endsAt: null,
    freezeAt: null,
    registrationOpen: true,
    maxTeamSize: 4,
    phase: 'RUNNING',
    frozen: false,
    ...over,
  };
}

export function meResponse(
  over: {
    role?: string;
    username?: string;
    xp?: number;
    team?: unknown;
    totpEnabled?: boolean;
    bio?: string | null;
    country?: string | null;
    avatarUrl?: string | null;
  } = {},
) {
  const username = over.username ?? 'alice';
  const totpEnabled = over.totpEnabled ?? false;
  return {
    user: {
      id: 'u-1',
      email: `${username}@example.com`,
      username,
      role: over.role ?? 'PLAYER',
      bio: over.bio ?? null,
      country: over.country ?? null,
      avatarUrl: over.avatarUrl ?? null,
      xp: over.xp ?? 150,
      level: 2,
      totpEnabled,
      createdAt: '2026-01-01T00:00:00.000Z',
    },
    team: over.team ?? null,
    xp: over.xp ?? 150,
    level: 2,
    totpEnabled,
  };
}

/** Routes that make the boot refresh succeed and /auth/me return the given user. */
export function signedIn(over: Parameters<typeof meResponse>[0] = {}): MockRoute[] {
  return [
    { method: 'POST', path: '/auth/refresh', body: { accessToken: 'token-1' } },
    { method: 'GET', path: '/auth/me', body: meResponse(over) },
  ];
}

/** In-memory stand-in for a socket.io client; tests drive server events with `serverEmit`. */
export class FakeSocket {
  connected = false;
  connectCalls = 0;
  disconnectCalls = 0;
  private handlers = new Map<string, Set<(...a: unknown[]) => void>>();

  on(event: string, fn: (...a: unknown[]) => void) {
    if (!this.handlers.has(event)) this.handlers.set(event, new Set());
    this.handlers.get(event)!.add(fn);
    return this;
  }
  off(event: string, fn: (...a: unknown[]) => void) {
    this.handlers.get(event)?.delete(fn);
    return this;
  }
  /** Client → server emits, for assertions. */
  emitted: { event: string; args: unknown[] }[] = [];
  emit(event: string, ...args: unknown[]) {
    this.emitted.push({ event, args });
    return this;
  }
  connect() {
    this.connectCalls += 1;
    return this;
  }
  disconnect() {
    this.disconnectCalls += 1;
    this.connected = false;
    return this;
  }
  listenerCount(event: string) {
    return this.handlers.get(event)?.size ?? 0;
  }
  /** Fires a server-side event (or a lifecycle event like connect/disconnect). */
  serverEmit<E extends keyof ServerToClientEvents | 'connect' | 'disconnect' | 'connect_error'>(
    event: E,
    ...args: unknown[]
  ) {
    if (event === 'connect') this.connected = true;
    if (event === 'disconnect') this.connected = false;
    act(() => {
      for (const fn of [...(this.handlers.get(event) ?? [])]) fn(...args);
    });
  }
}

export function fakeSocketFactory(): { socket: FakeSocket; factory: SocketFactory } {
  const socket = new FakeSocket();
  return { socket, factory: () => socket as unknown as ClientSocket };
}

/**
 * Tracks the router location for assertions. (Data routers build a fetch Request per navigation,
 * which jsdom's AbortSignal breaks; a MemoryRouter with the same route objects avoids that.)
 */
export interface RouterHandle {
  readonly location: Location;
  navigate: (to: string, opts?: { state?: unknown; replace?: boolean }) => void;
}

function RoutesWithProbe({
  routes,
  handle,
}: {
  routes: RouteObject[];
  handle: { location?: Location; navigate?: NavigateFunction };
}) {
  handle.location = useLocation();
  handle.navigate = useNavigate();
  return useRoutes(routes);
}

export function renderRoutes(
  routes: RouteObject[],
  path: string,
  wrap: (ui: React.ReactElement) => React.ReactElement = (ui) => ui,
) {
  const handle: { location?: Location; navigate?: NavigateFunction } = {};
  const utils = render(
    wrap(
      <MemoryRouter
        initialEntries={[path]}
        future={{ v7_startTransition: true, v7_relativeSplatPath: true }}
      >
        <RoutesWithProbe routes={routes} handle={handle} />
      </MemoryRouter>,
    ),
  );
  const router: RouterHandle = {
    get location() {
      return handle.location!;
    },
    navigate: (to, opts) =>
      act(() => {
        void handle.navigate!(to, opts);
      }),
  };
  return { ...utils, router };
}

/** Renders the real app routes at `path` with real providers, fake socket, mocked fetch. */
export function renderApp(path = '/', opts: { socket?: FakeSocket } = {}) {
  session.set(null);
  const fake = opts.socket ?? new FakeSocket();
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  const utils = renderRoutes(appRoutes, path, (ui) => (
    <Providers client={client} socketFactory={() => fake as unknown as ClientSocket}>
      {ui}
    </Providers>
  ));
  return { ...utils, client, socket: fake };
}
