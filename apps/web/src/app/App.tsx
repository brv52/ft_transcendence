import { type QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { type ReactNode, useState } from 'react';
import { createBrowserRouter, RouterProvider } from 'react-router-dom';
import { Toaster } from 'sonner';
import { AuthProvider } from '@/lib/auth';
import { type SocketFactory, SocketProvider } from '@/lib/socket';
import { readTheme } from '@/lib/theme';
import { createQueryClient } from './queryClient';
import { routes } from './routes';

export function Providers({
  children,
  client,
  socketFactory,
}: {
  children: ReactNode;
  client?: QueryClient;
  socketFactory?: SocketFactory;
}) {
  const [queryClient] = useState(() => client ?? createQueryClient());
  return (
    <QueryClientProvider client={queryClient}>
      <AuthProvider>
        <SocketProvider factory={socketFactory}>
          {children}
          <Toaster theme={readTheme()} richColors closeButton position="bottom-right" />
        </SocketProvider>
      </AuthProvider>
    </QueryClientProvider>
  );
}

/** Opt into the v7 behaviours now: no deprecation warnings in the console (§15.2). */
const ROUTER_FUTURE = {
  v7_relativeSplatPath: true,
  v7_fetcherPersist: true,
  v7_normalizeFormMethod: true,
  v7_partialHydration: true,
  v7_skipActionErrorRevalidation: true,
} as const;

const router = createBrowserRouter(routes, { future: ROUTER_FUTURE });

export function App() {
  return (
    <Providers>
      <RouterProvider router={router} future={{ v7_startTransition: true }} />
    </Providers>
  );
}
