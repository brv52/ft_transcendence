import {
  type LoginDto,
  type LoginResponse,
  type MeResponse,
  type RegisterDto,
  type Role,
  type SessionResponse,
  isMfaChallenge,
} from '@flaghub/shared';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from 'react';
import { type Api, api as defaultApi } from './api';
import { type Session, session as defaultSession } from './session';

export type AuthStatus = 'loading' | 'authenticated' | 'guest';

export interface MfaVerifyInput {
  mfaToken: string;
  code?: string;
  recoveryCode?: string;
}

export interface AuthContextValue {
  status: AuthStatus;
  me: MeResponse | null;
  hasRole: (...roles: Role[]) => boolean;
  /** Resolves to `{ mfaToken }` when a second factor is needed. */
  login: (dto: LoginDto) => Promise<{ mfaToken: string } | null>;
  verifyMfa: (input: MfaVerifyInput) => Promise<void>;
  register: (dto: RegisterDto) => Promise<void>;
  logout: () => Promise<void>;
  /** Drops the local session without calling the API (revoked elsewhere). */
  forget: () => void;
  reloadMe: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

const ME_KEY = ['me'] as const;

export function AuthProvider({
  children,
  api = defaultApi,
  session = defaultSession,
}: {
  children: ReactNode;
  api?: Api;
  session?: Session;
}) {
  const queryClient = useQueryClient();
  const [status, setStatus] = useState<AuthStatus>('loading');
  const [me, setMe] = useState<MeResponse | null>(null);

  const loadMe = useCallback(async () => {
    try {
      const data = await api.get<MeResponse>('/auth/me');
      // Mirrored into the cache so WS events invalidating ['me'] (XP, team changes) refetch it.
      queryClient.setQueryData(ME_KEY, data);
      setMe(data);
      setStatus('authenticated');
    } catch {
      session.set(null);
      setMe(null);
      setStatus('guest');
    }
  }, [api, session, queryClient]);

  const meQuery = useQuery({
    queryKey: ME_KEY,
    queryFn: () => api.get<MeResponse>('/auth/me'),
    enabled: status === 'authenticated',
    staleTime: Infinity,
  });
  useEffect(() => {
    if (meQuery.data && status === 'authenticated') setMe(meQuery.data);
  }, [meQuery.data, status]);

  // Boot: the refresh cookie (if any) is exchanged for an access token.
  useEffect(() => {
    let cancelled = false;
    void session.refresh().then(async (token) => {
      if (cancelled) return;
      if (token) await loadMe();
      else setStatus('guest');
    });
    return () => {
      cancelled = true;
    };
  }, [session, loadMe]);

  // A failed silent refresh anywhere (API 401, socket) ends the session.
  useEffect(
    () =>
      session.subscribe((token) => {
        if (token === null) {
          setMe(null);
          setStatus('guest');
        }
      }),
    [session],
  );

  const startSession = useCallback(
    async (s: SessionResponse) => {
      session.set(s.accessToken);
      await loadMe();
    },
    [session, loadMe],
  );

  const login = useCallback(
    async (dto: LoginDto) => {
      const res = await api.post<LoginResponse>('/auth/login', dto, { auth: false });
      if (isMfaChallenge(res)) return { mfaToken: res.mfaToken };
      await startSession(res);
      return null;
    },
    [api, startSession],
  );

  const verifyMfa = useCallback(
    async (input: MfaVerifyInput) => {
      await startSession(
        await api.post<SessionResponse>('/auth/2fa/verify', input, { auth: false }),
      );
    },
    [api, startSession],
  );

  const register = useCallback(
    async (dto: RegisterDto) => {
      await api.post('/auth/register', dto, { auth: false });
      // New accounts have no 2FA: log straight in.
      await login({ login: dto.username, password: dto.password });
    },
    [api, login],
  );

  const forget = useCallback(() => {
    session.set(null);
    queryClient.clear();
  }, [session, queryClient]);

  const logout = useCallback(async () => {
    try {
      await api.post('/auth/logout', undefined, { auth: false });
    } catch {
      // Logging out locally is what matters; the cookie expires on its own.
    }
    forget();
  }, [api, forget]);

  const value = useMemo<AuthContextValue>(
    () => ({
      status,
      me,
      hasRole: (...roles) => !!me && roles.includes(me.user.role),
      login,
      verifyMfa,
      register,
      logout,
      forget,
      reloadMe: loadMe,
    }),
    [status, me, login, verifyMfa, register, logout, forget, loadMe],
  );
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside <AuthProvider>');
  return ctx;
}
