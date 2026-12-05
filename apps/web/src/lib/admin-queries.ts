import type {
  AdminAttackboxView,
  AdminCtfConfig,
  AdminInstanceView,
  AdminStats,
  AdminUserView,
  AuditLogView,
  FlagShareAlertView,
  Paginated,
  Role,
} from '@flaghub/shared';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { api } from './api';

export const ADMIN_PAGE_SIZE = 25;

/** All admin data lives under ['admin', …] so admin WS events can refresh it as a family. */
export const ak = {
  stats: ['admin', 'stats'] as const,
  users: (f: object) => ['admin', 'users', f] as const,
  instances: (f: object) => ['admin', 'instances', f] as const,
  attackboxes: (f: object) => ['admin', 'attackboxes', f] as const,
  alerts: (f: object) => ['admin', 'alerts', f] as const,
  audit: (f: object) => ['admin', 'audit', f] as const,
  config: ['admin', 'config'] as const,
};

const page = <T>(path: string, query: Record<string, string | number | boolean | undefined>) =>
  api.get<Paginated<T>>(path, { query: { pageSize: ADMIN_PAGE_SIZE, ...query } });

export const useAdminStats = () =>
  useQuery({
    queryKey: ak.stats,
    queryFn: () => api.get<AdminStats>('/admin/stats'),
    refetchInterval: 15_000,
  });

export interface UserFilter {
  page: number;
  q: string;
  role?: Role;
  banned?: boolean;
}
export const useAdminUsers = (f: UserFilter) =>
  useQuery({
    queryKey: ak.users(f),
    queryFn: () =>
      page<AdminUserView>('/admin/users', {
        page: f.page,
        q: f.q || undefined,
        role: f.role,
        banned: f.banned,
      }),
    placeholderData: keepPreviousData,
  });

export const useAdminInstances = (f: { page: number; active: boolean }) =>
  useQuery({
    queryKey: ak.instances(f),
    queryFn: () =>
      page<AdminInstanceView>('/admin/instances', { page: f.page, active: f.active || undefined }),
    placeholderData: keepPreviousData,
  });

export const useAdminAttackboxes = (f: { page: number; active: boolean }) =>
  useQuery({
    queryKey: ak.attackboxes(f),
    queryFn: () =>
      page<AdminAttackboxView>('/admin/attackboxes', {
        page: f.page,
        active: f.active || undefined,
      }),
    placeholderData: keepPreviousData,
  });

export const useFlagAlerts = (f: { page: number; resolved: boolean }) =>
  useQuery({
    queryKey: ak.alerts(f),
    queryFn: () =>
      page<FlagShareAlertView>('/admin/flag-share-alerts', { page: f.page, resolved: f.resolved }),
    placeholderData: keepPreviousData,
  });

export const useAuditLogs = (f: { page: number; action: string }) =>
  useQuery({
    queryKey: ak.audit(f),
    queryFn: () =>
      page<AuditLogView>('/admin/audit-logs', { page: f.page, action: f.action || undefined }),
    placeholderData: keepPreviousData,
  });

export const useAdminConfig = () =>
  useQuery({ queryKey: ak.config, queryFn: () => api.get<AdminCtfConfig>('/admin/config') });
