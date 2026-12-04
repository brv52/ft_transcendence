import type { CtfStatus, ScoreRow } from '@flaghub/shared';
import { useQuery } from '@tanstack/react-query';
import { api } from './api';

export const useCtfStatus = () =>
  useQuery({
    queryKey: ['ctf'],
    queryFn: () => api.get<CtfStatus>('/ctf', { auth: false }),
    staleTime: 30_000,
  });

export const useScoreboard = () =>
  useQuery({
    queryKey: ['scoreboard'],
    queryFn: () => api.get<ScoreRow[]>('/scoreboard'),
    staleTime: 10_000,
  });
