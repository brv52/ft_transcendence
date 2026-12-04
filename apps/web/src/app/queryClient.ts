import { QueryClient } from '@tanstack/react-query';
import { ApiError } from '@/lib/api';

export function createQueryClient(): QueryClient {
  return new QueryClient({
    defaultOptions: {
      queries: {
        staleTime: 15_000,
        refetchOnWindowFocus: false,
        // Client errors will not fix themselves: retry only network/5xx failures.
        retry: (count, err) => count < 2 && !(err instanceof ApiError && err.status < 500),
      },
      mutations: { retry: false },
    },
  });
}
