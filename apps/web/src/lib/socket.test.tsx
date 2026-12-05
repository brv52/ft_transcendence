import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, render, renderHook, screen, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { toast } from 'sonner';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ReconnectBanner } from '@/components/layout/ReconnectBanner';
import { fakeSocketFactory, type FakeSocket } from '@/test/utils';
import { session } from './session';
import {
  defaultSocketFactory,
  invalidateFor,
  SocketProvider,
  usePresence,
  useSocket,
  useSocketEvent,
} from './socket';

vi.mock('sonner', () => ({ toast: { error: vi.fn(), info: vi.fn(), success: vi.fn() } }));

function setup(children: ReactNode = <ReconnectBanner />) {
  const client = new QueryClient();
  const invalidate = vi.spyOn(client, 'invalidateQueries');
  const { socket, factory } = fakeSocketFactory();
  const utils = render(
    <QueryClientProvider client={client}>
      <SocketProvider factory={factory}>{children}</SocketProvider>
    </QueryClientProvider>,
  );
  return { socket, client, invalidate, ...utils };
}

const keys = (spy: { mock: { calls: unknown[][] } }) =>
  spy.mock.calls.map((c) => JSON.stringify((c[0] as { queryKey: unknown }).queryKey));

describe('SocketProvider', () => {
  beforeEach(() => session.set(null));
  afterEach(() => vi.restoreAllMocks());

  it('connects once on mount and disconnects on unmount, removing its listeners', () => {
    const { socket, unmount } = setup();
    expect(socket.connectCalls).toBe(1);
    expect(socket.listenerCount('instance:status')).toBe(1);
    unmount();
    expect(socket.disconnectCalls).toBe(1);
    expect(socket.listenerCount('instance:status')).toBe(0);
    expect(socket.listenerCount('connect')).toBe(0);
  });

  it('shows the reconnect banner only after a live connection was lost, and refetches on reconnect', () => {
    const { socket, invalidate } = setup();
    socket.serverEmit('disconnect', 'transport close');
    expect(screen.queryByRole('status')).toBeNull();
    socket.serverEmit('connect');
    expect(invalidate).not.toHaveBeenCalled();
    socket.serverEmit('disconnect', 'transport close');
    expect(screen.getByRole('status')).toHaveTextContent(/Reconnecting/);
    socket.serverEmit('connect');
    expect(screen.queryByRole('status')).toBeNull();
    expect(keys(invalidate)).toEqual(['["scoreboard"]', '["instances"]']);
  });

  it('server events invalidate the matching queries', () => {
    const { socket, invalidate } = setup();
    socket.serverEmit('solve:new', {});
    socket.serverEmit('team:member', {});
    expect(keys(invalidate)).toEqual(['["challenges"]', '["scoreboard"]', '["team"]', '["me"]']);
  });

  it('a server-side disconnect (expired/revoked token) refreshes the token, then reconnects', async () => {
    const refresh = vi.spyOn(session, 'refresh').mockResolvedValue('new');
    const { socket } = setup();
    socket.serverEmit('connect');
    socket.serverEmit('disconnect', 'io server disconnect');
    await waitFor(() => expect(socket.connectCalls).toBe(2));
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it('an unauthorized handshake retries once with a fresh token (no loop)', async () => {
    const refresh = vi.spyOn(session, 'refresh').mockResolvedValue(null);
    const { socket } = setup();
    socket.serverEmit('connect_error', new Error('unauthorized'));
    await waitFor(() => expect(socket.connectCalls).toBe(2));
    socket.serverEmit('connect_error', new Error('unauthorized'));
    socket.serverEmit('connect_error', new Error('xhr poll error'));
    await Promise.resolve();
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it('session:revoked: a successful refresh stays silent, a failed one tells the user', async () => {
    const refresh = vi
      .spyOn(session, 'refresh')
      .mockResolvedValueOnce('kept')
      .mockResolvedValueOnce(null);
    const { socket } = setup();
    socket.serverEmit('session:revoked', { reason: 'password' });
    await waitFor(() => expect(refresh).toHaveBeenCalledTimes(1));
    expect(toast.error).not.toHaveBeenCalled();
    socket.serverEmit('session:revoked', { reason: 'banned' });
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('You have been signed out.'));
  });

  it('tracks teammate presence from snapshots and changes; clears it while offline', () => {
    const seen: (boolean | undefined)[] = [];
    function Probe() {
      seen.push(usePresence('u1'));
      return null;
    }
    const { socket } = setup(<Probe />);
    socket.serverEmit('team:presence', { userId: 'u1', online: true });
    expect(seen.at(-1)).toBe(true);
    socket.serverEmit('team:presence', { userId: 'u1', online: false });
    expect(seen.at(-1)).toBe(false);
    socket.serverEmit('team:presence', { userId: 'u1', online: true });
    socket.serverEmit('disconnect', 'transport close');
    expect(seen.at(-1)).toBeUndefined();
  });

  it('achievement unlocks get their own toast; their XP does not toast twice', () => {
    const { socket } = setup();
    socket.serverEmit('achievement:unlocked', {
      code: 'FIRST_SOLVE',
      name: 'Hello, World',
      icon: 'flag',
      tier: 'bronze',
      xpReward: 25,
    });
    socket.serverEmit('xp:gained', {
      amount: 25,
      reason: 'ACHIEVEMENT',
      xp: 75,
      level: 1,
      levelUp: false,
    });
    expect(toast.success).toHaveBeenCalledTimes(1);
    expect(toast.success).toHaveBeenCalledWith(
      'Achievement unlocked: Hello, World',
      expect.objectContaining({ description: '+25 XP' }),
    );
    socket.serverEmit('xp:gained', {
      amount: 25,
      reason: 'ACHIEVEMENT',
      xp: 100,
      level: 2,
      levelUp: true,
    });
    expect(toast.success).toHaveBeenLastCalledWith('Level up! You are now level 2');
  });

  it('toasts announcements and XP (level up wording)', () => {
    const { socket } = setup();
    socket.serverEmit('announcement:new', {
      id: 'a',
      title: 'Hint drop',
      body: 'Check crypto',
      createdAt: '',
    });
    socket.serverEmit('xp:gained', {
      amount: 50,
      reason: 'SOLVE',
      xp: 50,
      level: 1,
      levelUp: false,
    });
    socket.serverEmit('xp:gained', {
      amount: 50,
      reason: 'SOLVE',
      xp: 100,
      level: 2,
      levelUp: true,
    });
    expect(toast.info).toHaveBeenCalledWith('Hint drop', { description: 'Check crypto' });
    expect(toast.success).toHaveBeenCalledWith('+50 XP');
    expect(toast.success).toHaveBeenCalledWith('Level up! You are now level 2');
  });

  it('logging in or out reconnects so the server re-evaluates rooms; token refreshes do not', () => {
    const { socket } = setup();
    socket.serverEmit('connect');
    act(() => session.set('t1'));
    expect(socket.disconnectCalls).toBe(1);
    socket.serverEmit('connect');
    act(() => session.set('t2'));
    expect(socket.disconnectCalls).toBe(1);
    act(() => session.set(null));
    expect(socket.disconnectCalls).toBe(2);
  });

  it('a login during the handshake waits for the connection instead of aborting it', () => {
    const { socket, invalidate } = setup();
    act(() => session.set('t1'));
    expect(socket.disconnectCalls).toBe(0);
    socket.serverEmit('connect');
    expect(socket.disconnectCalls).toBe(1);
    expect(socket.connectCalls).toBe(2);
    // The deferred bounce is not a "reconnect after an outage": no refetch, no banner.
    socket.serverEmit('connect');
    expect(invalidate).not.toHaveBeenCalled();
    expect(screen.queryByRole('status')).toBeNull();
    // A failed attempt drops the pending bounce: the retry already carries the new token.
    socket.serverEmit('disconnect', 'transport close');
    act(() => session.set(null));
    socket.serverEmit('connect_error', new Error('xhr poll error'));
    socket.serverEmit('connect');
    expect(socket.disconnectCalls).toBe(1);
  });

  it('useSocketEvent subscribes with the latest handler and cleans up', () => {
    const client = new QueryClient();
    const { socket, factory } = fakeSocketFactory();
    const seen: string[] = [];
    const wrapper = ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={client}>
        <SocketProvider factory={factory}>{children}</SocketProvider>
      </QueryClientProvider>
    );
    const { rerender, unmount } = renderHook(
      ({ tag }: { tag: string }) => {
        useSocketEvent('team:presence', (p) => seen.push(`${tag}:${p.userId}`));
        return useSocket().state;
      },
      { wrapper, initialProps: { tag: 'a' } },
    );
    (socket as FakeSocket).serverEmit('team:presence', { userId: 'u1', online: true });
    rerender({ tag: 'b' });
    (socket as FakeSocket).serverEmit('team:presence', { userId: 'u2', online: true });
    expect(seen).toEqual(['a:u1', 'b:u2']);
    unmount();
    expect((socket as FakeSocket).listenerCount('team:presence')).toBe(0);
  });

  it('invalidateFor ignores events without query keys; hooks need the provider', () => {
    const client = new QueryClient();
    const spy = vi.spyOn(client, 'invalidateQueries');
    invalidateFor(client, 'team:presence');
    expect(spy).not.toHaveBeenCalled();
    vi.spyOn(console, 'error').mockImplementation(() => {});
    expect(() => renderHook(() => useSocket())).toThrow(/SocketProvider/);
  });

  it('the default factory targets /ws over /socket.io and sends the current token on each connect', () => {
    session.set('abc');
    const s = defaultSocketFactory(session);
    const auth = (s.io.opts as unknown as { path: string }).path;
    expect(auth).toBe('/socket.io');
    const cb = vi.fn();
    (s as unknown as { auth: (cb: (d: object) => void) => void }).auth(cb);
    expect(cb).toHaveBeenCalledWith({ token: 'abc' });
    session.set(null);
    (s as unknown as { auth: (cb: (d: object) => void) => void }).auth(cb);
    expect(cb).toHaveBeenLastCalledWith({});
    expect(s.connected).toBe(false);
  });
});
