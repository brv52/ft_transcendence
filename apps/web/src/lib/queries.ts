import type {
  AchievementStat,
  AnnouncementPayload,
  ChallengeCard,
  ChallengeCardGuest,
  ChallengeDetail,
  ChallengeSolveRow,
  CtfStatus,
  GraphSeries,
  InstanceView,
  LeaderboardRow,
  MyInviteView,
  NotificationList,
  Paginated,
  ProgressView,
  ScoreRow,
  TeamDetail,
  TeamInviteView,
  TeamListItem,
  UserProfile,
  SessionView,
  AuthorChallengeView,
  AttackboxView,
  ChallengeCheckView,
  PlatformMeta,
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
  teams: (page: number, q: string) => ['teams', page, q] as const,
  team: (slug: string) => ['team', 'detail', slug] as const,
  teamInvites: (teamId: string) => ['team', 'invites', teamId] as const,
  inviteCode: (teamId: string) => ['team', 'code', teamId] as const,
  myInvites: ['team', 'my-invites'] as const,
  profile: (username: string) => ['profile', username] as const,
  achievements: ['achievements'] as const,
  progress: ['me', 'progress'] as const,
  notifications: (page: number, unread: boolean) => ['notifications', page, unread] as const,
  unread: ['notifications', 'unread'] as const,
  announcements: ['announcements'] as const,
  sessions: ['me', 'sessions'] as const,
  authorChallenges: ['author', 'challenges'] as const,
  authorChallenge: (id: string) => ['author', 'challenges', id] as const,
  authorChecks: (id: string) => ['author', 'challenges', id, 'checks'] as const,
  attackbox: ['attackbox'] as const,
  meta: ['meta'] as const,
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

/** The team's instance for a challenge; `null` when there is none (the API answers 204). */
export const useInstance = (challengeId: string, enabled = true) =>
  useQuery({
    queryKey: qk.instance(challengeId),
    queryFn: async () => {
      try {
        return (
          (await api.get<InstanceView | undefined>(`/challenges/${challengeId}/instance`)) ?? null
        );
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
      api.get<Paginated<LeaderboardRow>>('/leaderboard/users', {
        query: { page, pageSize: LEADERBOARD_PAGE_SIZE, q },
        auth: false,
      }),
    placeholderData: keepPreviousData,
  });

export const TEAMS_PAGE_SIZE = 24;

export const useTeams = (page: number, q: string) =>
  useQuery({
    queryKey: qk.teams(page, q),
    queryFn: () =>
      api.get<Paginated<TeamListItem>>('/teams', {
        query: { page, pageSize: TEAMS_PAGE_SIZE, q },
        auth: false,
      }),
    placeholderData: keepPreviousData,
  });

export const useTeam = (slug: string | undefined) =>
  useQuery({
    queryKey: qk.team(slug ?? ''),
    queryFn: () => api.get<TeamDetail>(`/teams/${encodeURIComponent(slug!)}`, { auth: false }),
    enabled: !!slug,
  });

export const useTeamInvites = (teamId: string, enabled: boolean) =>
  useQuery({
    queryKey: qk.teamInvites(teamId),
    queryFn: () => api.get<TeamInviteView[]>(`/teams/${teamId}/invites`),
    enabled,
  });

export const useInviteCode = (teamId: string) =>
  useQuery({
    queryKey: qk.inviteCode(teamId),
    queryFn: () => api.get<{ inviteCode: string }>(`/teams/${teamId}/invite-code`),
  });

export const useMyInvites = (enabled: boolean) =>
  useQuery({
    queryKey: qk.myInvites,
    queryFn: () => api.get<MyInviteView[]>('/users/me/invites'),
    enabled,
  });

export const useProfile = (username: string | undefined) =>
  useQuery({
    queryKey: qk.profile(username ?? ''),
    queryFn: () => api.get<UserProfile>(`/users/${encodeURIComponent(username!)}`, { auth: false }),
    enabled: !!username,
  });

export const useAchievements = () =>
  useQuery({
    queryKey: qk.achievements,
    queryFn: () => api.get<AchievementStat[]>('/achievements', { auth: false }),
    staleTime: 60_000,
  });

export const useProgress = (enabled: boolean) =>
  useQuery({
    queryKey: qk.progress,
    queryFn: () => api.get<ProgressView>('/users/me/progress'),
    enabled,
  });

export const NOTIFICATIONS_PAGE_SIZE = 20;

export const useNotifications = (page: number, unreadOnly: boolean) =>
  useQuery({
    queryKey: qk.notifications(page, unreadOnly),
    queryFn: () =>
      api.get<NotificationList>('/notifications', {
        query: { page, pageSize: NOTIFICATIONS_PAGE_SIZE, unread: unreadOnly ? 1 : undefined },
      }),
    placeholderData: keepPreviousData,
  });

/** Unread count for the bell: one tiny request, refreshed by `notification:new`. */
export const useUnreadCount = (enabled: boolean) =>
  useQuery({
    queryKey: qk.unread,
    queryFn: async () =>
      (await api.get<NotificationList>('/notifications', { query: { pageSize: 1, unread: 1 } }))
        .unread,
    enabled,
  });

export const useAnnouncements = () =>
  useQuery({
    queryKey: qk.announcements,
    queryFn: () => api.get<AnnouncementPayload[]>('/announcements', { auth: false }),
    staleTime: 60_000,
  });

export function useSessions() {
  return useQuery({
    queryKey: qk.sessions,
    queryFn: () => api.get<SessionView[]>('/auth/sessions'),
  });
}

export function useAuthorChallenges() {
  return useQuery({
    queryKey: qk.authorChallenges,
    queryFn: () => api.get<AuthorChallengeView[]>('/author/challenges'),
  });
}

export function useAuthorChallenge(id: string | undefined) {
  return useQuery({
    queryKey: qk.authorChallenge(id ?? ''),
    queryFn: () => api.get<AuthorChallengeView>(`/author/challenges/${id}`),
    enabled: !!id,
  });
}

export function useAuthorChecks(id: string | undefined, enabled = true) {
  return useQuery({
    queryKey: qk.authorChecks(id ?? ''),
    queryFn: () => api.get<ChallengeCheckView[]>(`/author/challenges/${id}/checks`),
    enabled: !!id && enabled,
  });
}

/** Public platform metadata: whether the machine sandbox is degraded, attackbox availability. */
export function useMeta() {
  return useQuery({
    queryKey: qk.meta,
    queryFn: () => api.get<PlatformMeta>('/meta', { auth: false }),
    staleTime: 60_000,
  });
}

/** The team's attackbox, or null when none is running (the API answers 204). */
export function useAttackbox(enabled = true) {
  return useQuery({
    queryKey: qk.attackbox,
    queryFn: async () => (await api.get<AttackboxView | undefined>('/attackbox')) ?? null,
    enabled,
  });
}
