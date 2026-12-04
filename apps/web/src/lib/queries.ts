import type {
  ChallengeCard,
  ChallengeCardGuest,
  ChallengeDetail,
  ChallengeSolveRow,
  CtfStatus,
  GraphSeries,
  InstanceView,
  LeaderboardUser,
  Paginated,
  ScoreRow,
} from '@flaghub/shared';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { api, ApiError } from './api';

/**
 * Query keys are hierarchical so one WebSocket event can invalidate a whole family
 * (see `invalidateFor` in socket.tsx): ['challenges', ...], ['instances', ...], ['scoreboard', ...].
 */
export const qk = {
  ctf: ['ctf'] as const,
  categories: ['categories'] as const,
  challenges: ['challenges'] as const,
  challenge: (id: string) => ['challenges', id] as const,
  solves: (id: string) => ['challenges', id, 'solves'] as const,
  instance: (challengeId: string) => ['instances', challengeId] as const,
  scoreboard: ['scoreboard'] as const,
  graph: (top: number) => ['scoreboard', 'graph', top] as const,
  leaderboard: (page: number, q: string) => ['leaderboard', page, q] as const,
};

export interface CategoryView {
  id: string;
  slug: string;
  name: string;
  color: string;
  order: number;
  challengeCount: number;
}

export const useCtfStatus = () =>
  useQuery({
    queryKey: qk.ctf,
    queryFn: () => api.get<CtfStatus>('/ctf', { auth: false }),
    staleTime: 30_000,
  });

export const useScoreboard = () =>
  useQuery({
    queryKey: qk.scoreboard,
    queryFn: () => api.get<ScoreRow[]>('/scoreboard'),
    staleTime: 10_000,
  });

export const useScoreGraph = (top = 10) =>
  useQuery({
    queryKey: qk.graph(top),
    queryFn: () => api.get<GraphSeries[]>('/scoreboard/graph', { query: { top } }),
    staleTime: 10_000,
  });

export const useCategories = () =>
  useQuery({
    queryKey: qk.categories,
    queryFn: () => api.get<CategoryView[]>('/categories', { auth: false }),
    staleTime: 5 * 60_000,
  });

/**
 * The whole published list (a few dozen rows): filters run on the client, so switching them is
 * instant and a single cache entry is refreshed by solve events.
 */
export const useChallenges = () =>
  useQuery({
    queryKey: qk.challenges,
    queryFn: () => api.get<ChallengeCard[] | ChallengeCardGuest[]>('/challenges'),
  });

export const useChallenge = (id: string | undefined) =>
  useQuery({
    queryKey: qk.challenge(id ?? ''),
    queryFn: () => api.get<ChallengeDetail>(`/challenges/${id}`),
    enabled: !!id,
  });

export const useChallengeSolves = (id: string, enabled: boolean) =>
  useQuery({
    queryKey: qk.solves(id),
    queryFn: () => api.get<ChallengeSolveRow[]>(`/challenges/${id}/solves`),
    enabled,
  });

/** The team's instance for a challenge; `null` when there is none (the API answers 404). */
export const useInstance = (challengeId: string, enabled = true) =>
  useQuery({
    queryKey: qk.instance(challengeId),
    queryFn: async () => {
      try {
        return await api.get<InstanceView>(`/challenges/${challengeId}/instance`);
      } catch (err) {
        if (err instanceof ApiError && err.status === 404) return null;
        throw err;
      }
    },
    enabled,
  });

export const LEADERBOARD_PAGE_SIZE = 25;

export const useLeaderboard = (page: number, q: string) =>
  useQuery({
    queryKey: qk.leaderboard(page, q),
    queryFn: () =>
      api.get<Paginated<LeaderboardUser>>('/users', {
        query: { page, pageSize: LEADERBOARD_PAGE_SIZE, q },
        auth: false,
      }),
    placeholderData: keepPreviousData,
  });
