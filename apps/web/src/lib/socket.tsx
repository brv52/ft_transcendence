import {
  type ClientToServerEvents,
  type ServerToClientEvents,
  WS_NAMESPACE,
  WS_PATH,
} from '@flaghub/shared';
import { type QueryClient, useQueryClient } from '@tanstack/react-query';
import { createContext, type ReactNode, useContext, useEffect, useRef, useState } from 'react';
import { io, type Socket } from 'socket.io-client';
import { toast } from 'sonner';
import { type Session, session as defaultSession } from './session';

export type ClientSocket = Socket<ServerToClientEvents, ClientToServerEvents>;
export type ConnectionState = 'connecting' | 'connected' | 'reconnecting';
export type SocketFactory = (session: Session) => ClientSocket;

export const defaultSocketFactory: SocketFactory = (session) =>
  io(WS_NAMESPACE, {
    path: WS_PATH,
    transports: ['websocket', 'polling'],
    autoConnect: false,
    reconnectionDelay: 1000,
    reconnectionDelayMax: 10_000,
    // Evaluated on every (re)connect, so a refreshed token is always used.
    auth: (cb) => cb(session.accessToken ? { token: session.accessToken } : {}),
  });

interface SocketContextValue {
  socket: ClientSocket;
  state: ConnectionState;
}

const SocketContext = createContext<SocketContextValue | null>(null);

/** Query keys refreshed by each server event (§11: the client invalidates, then refetches). */
export function invalidateFor(qc: QueryClient, event: keyof ServerToClientEvents): void {
  const keys: Partial<Record<keyof ServerToClientEvents, string[][]>> = {
    'solve:new': [['challenges'], ['scoreboard']],
    'team:solve': [['challenges'], ['team']],
    'scoreboard:update': [['scoreboard']],
    'instance:status': [['instances']],
    'team:member': [['team'], ['me']],
    'notification:new': [['notifications']],
    'xp:gained': [['me']],
    'achievement:unlocked': [['me']],
    'announcement:new': [['announcements']],
    'admin:flag-share': [['admin', 'alerts']],
    'admin:instance': [['admin', 'instances']],
  };
  for (const queryKey of keys[event] ?? []) void qc.invalidateQueries({ queryKey });
}

const INVALIDATING: (keyof ServerToClientEvents)[] = [
  'solve:new',
  'team:solve',
  'scoreboard:update',
  'instance:status',
  'team:member',
  'notification:new',
  'xp:gained',
  'achievement:unlocked',
  'announcement:new',
  'admin:flag-share',
  'admin:instance',
];

export function SocketProvider({
  children,
  factory = defaultSocketFactory,
  session = defaultSession,
}: {
  children: ReactNode;
  factory?: SocketFactory;
  session?: Session;
}) {
  const qc = useQueryClient();
  const [socket] = useState(() => factory(session));
  const [state, setState] = useState<ConnectionState>('connecting');

  useEffect(() => {
    let everConnected = false;
    let authRetries = 0;

    const reconnectWithFreshToken = () => {
      void session.refresh().finally(() => socket.connect());
    };

    const onConnect = () => {
      authRetries = 0;
      setState('connected');
      // Events may have been missed while offline (§11): refetch what is live.
      if (everConnected) {
        void qc.invalidateQueries({ queryKey: ['scoreboard'] });
        void qc.invalidateQueries({ queryKey: ['instances'] });
      }
      everConnected = true;
    };
    const onDisconnect = (reason: Socket.DisconnectReason) => {
      setState(everConnected ? 'reconnecting' : 'connecting');
      // The server cut us (token expired or session revoked): socket.io will not retry by itself.
      if (reason === 'io server disconnect') reconnectWithFreshToken();
    };
    const onConnectError = (err: Error) => {
      if (err.message === 'unauthorized' && authRetries++ < 1) reconnectWithFreshToken();
    };
    const onRevoked = () => {
      void session.refresh().then((token) => {
        if (!token) toast.error('You have been signed out.');
      });
    };
    const onAnnouncement: ServerToClientEvents['announcement:new'] = (a) =>
      toast.info(a.title, { description: a.body });
    const onXp: ServerToClientEvents['xp:gained'] = (x) =>
      x.levelUp
        ? toast.success(`Level up! You are now level ${x.level}`)
        : toast.success(`+${x.amount} XP`);

    socket.on('connect', onConnect);
    socket.on('disconnect', onDisconnect);
    socket.on('connect_error', onConnectError);
    socket.on('session:revoked', onRevoked);
    socket.on('announcement:new', onAnnouncement);
    socket.on('xp:gained', onXp);
    const invalidators = INVALIDATING.map((event) => {
      const fn = () => invalidateFor(qc, event);
      (socket.on as (e: string, f: () => void) => void)(event, fn);
      return () => (socket.off as (e: string, f: () => void) => void)(event, fn);
    });

    // Logging in or out changes who we are: reconnect so the server re-evaluates rooms.
    let authed = session.accessToken !== null;
    const unsubscribe = session.subscribe((token) => {
      if ((token !== null) !== authed) {
        authed = token !== null;
        socket.disconnect().connect();
      }
    });

    socket.connect();
    return () => {
      unsubscribe();
      for (const off of invalidators) off();
      socket.off('connect', onConnect);
      socket.off('disconnect', onDisconnect);
      socket.off('connect_error', onConnectError);
      socket.off('session:revoked', onRevoked);
      socket.off('announcement:new', onAnnouncement);
      socket.off('xp:gained', onXp);
      socket.disconnect();
    };
  }, [socket, session, qc]);

  return <SocketContext.Provider value={{ socket, state }}>{children}</SocketContext.Provider>;
}

export function useSocket(): SocketContextValue {
  const ctx = useContext(SocketContext);
  if (!ctx) throw new Error('useSocket must be used inside <SocketProvider>');
  return ctx;
}

/** Subscribes to a server event for the component's lifetime (latest handler always used). */
export function useSocketEvent<E extends keyof ServerToClientEvents>(
  event: E,
  handler: ServerToClientEvents[E],
): void {
  const { socket } = useSocket();
  const ref = useRef(handler);
  ref.current = handler;
  useEffect(() => {
    const fn = (...args: unknown[]) => (ref.current as (...a: unknown[]) => void)(...args);
    (socket.on as (e: string, f: typeof fn) => void)(event, fn);
    return () => {
      (socket.off as (e: string, f: typeof fn) => void)(event, fn);
    };
  }, [socket, event]);
}
