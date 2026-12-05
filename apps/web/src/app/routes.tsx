import { Navigate, type RouteObject } from 'react-router-dom';
import { Layout } from '@/components/layout/Layout';
import { HomePage } from '@/pages/HomePage';
import { LoginPage } from '@/pages/LoginPage';
import { LoginTwoFactorPage } from '@/pages/LoginTwoFactorPage';
import { NotFoundPage } from '@/pages/NotFoundPage';
import { RegisterPage } from '@/pages/RegisterPage';
import { GuestOnly, RequireAuth } from './guards';
import { lazyNamed } from './lazy';

const ChallengesPage = lazyNamed(() => import('@/pages/ChallengesPage'), 'ChallengesPage');
const ChallengeDialog = lazyNamed(
  () => import('@/components/challenges/ChallengeDialog'),
  'ChallengeDialog',
);
const ScoreboardPage = lazyNamed(() => import('@/pages/ScoreboardPage'), 'ScoreboardPage');
const LeaderboardPage = lazyNamed(() => import('@/pages/LeaderboardPage'), 'LeaderboardPage');
const TeamsPage = lazyNamed(() => import('@/pages/TeamsPage'), 'TeamsPage');
const TeamPage = lazyNamed(() => import('@/pages/TeamPage'), 'TeamPage');
const MyTeamPage = lazyNamed(() => import('@/pages/MyTeamPage'), 'MyTeamPage');
const ProfilePage = lazyNamed(() => import('@/pages/ProfilePage'), 'ProfilePage');
const NotificationsPage = lazyNamed(() => import('@/pages/NotificationsPage'), 'NotificationsPage');
const TerminalPage = lazyNamed(() => import('@/pages/TerminalPage'), 'TerminalPage');
const SettingsLayout = lazyNamed(() => import('@/pages/settings/SettingsLayout'), 'SettingsLayout');
const ProfileSettings = lazyNamed(
  () => import('@/pages/settings/ProfileSettings'),
  'ProfileSettings',
);
const SecuritySettings = lazyNamed(
  () => import('@/pages/settings/SecuritySettings'),
  'SecuritySettings',
);
const AccountSettings = lazyNamed(
  () => import('@/pages/settings/AccountSettings'),
  'AccountSettings',
);
const AuthorPage = lazyNamed(() => import('@/pages/author/AuthorPage'), 'AuthorPage');
const AuthorNewPage = lazyNamed(() => import('@/pages/author/AuthorNewPage'), 'AuthorNewPage');
const AuthorEditPage = lazyNamed(() => import('@/pages/author/AuthorEditPage'), 'AuthorEditPage');
const AdminLayout = lazyNamed(() => import('@/pages/admin/AdminLayout'), 'AdminLayout');
const AdminDashboardPage = lazyNamed(
  () => import('@/pages/admin/AdminDashboardPage'),
  'AdminDashboardPage',
);
const AdminUsersPage = lazyNamed(() => import('@/pages/admin/AdminUsersPage'), 'AdminUsersPage');
const AdminTeamsPage = lazyNamed(() => import('@/pages/admin/AdminTeamsPage'), 'AdminTeamsPage');
const AdminChallengesPage = lazyNamed(
  () => import('@/pages/admin/AdminChallengesPage'),
  'AdminChallengesPage',
);
const AdminInstancesPage = lazyNamed(
  () => import('@/pages/admin/AdminInstancesPage'),
  'AdminInstancesPage',
);
const AdminAttackboxesPage = lazyNamed(
  () => import('@/pages/admin/AdminAttackboxesPage'),
  'AdminAttackboxesPage',
);
const AdminAlertsPage = lazyNamed(() => import('@/pages/admin/AdminAlertsPage'), 'AdminAlertsPage');
const AdminAnnouncementsPage = lazyNamed(
  () => import('@/pages/admin/AdminAnnouncementsPage'),
  'AdminAnnouncementsPage',
);
const AdminConfigPage = lazyNamed(() => import('@/pages/admin/AdminConfigPage'), 'AdminConfigPage');
const AdminAuditPage = lazyNamed(() => import('@/pages/admin/AdminAuditPage'), 'AdminAuditPage');
const PrivacyPage = lazyNamed(() => import('@/pages/legal/PrivacyPage'), 'PrivacyPage');
const TermsPage = lazyNamed(() => import('@/pages/legal/TermsPage'), 'TermsPage');

export const routes: RouteObject[] = [
  {
    element: <Layout />,
    children: [
      { path: '/', element: <HomePage /> },
      {
        path: '/login',
        element: (
          <GuestOnly>
            <LoginPage />
          </GuestOnly>
        ),
      },
      {
        path: '/login/2fa',
        element: (
          <GuestOnly>
            <LoginTwoFactorPage />
          </GuestOnly>
        ),
      },
      {
        path: '/register',
        element: (
          <GuestOnly home="/team">
            <RegisterPage />
          </GuestOnly>
        ),
      },
      {
        path: '/challenges',
        element: (
          <RequireAuth>
            <ChallengesPage />
          </RequireAuth>
        ),
        children: [{ path: ':slug', element: <ChallengeDialog /> }],
      },
      { path: '/scoreboard', element: <ScoreboardPage /> },
      { path: '/leaderboard', element: <LeaderboardPage /> },
      { path: '/teams', element: <TeamsPage /> },
      { path: '/teams/:slug', element: <TeamPage /> },
      {
        path: '/team',
        element: (
          <RequireAuth>
            <MyTeamPage />
          </RequireAuth>
        ),
      },
      { path: '/users/:username', element: <ProfilePage /> },
      {
        path: '/author',
        element: (
          <RequireAuth roles={['AUTHOR', 'ADMIN']}>
            <AuthorPage />
          </RequireAuth>
        ),
      },
      {
        path: '/author/challenges/new',
        element: (
          <RequireAuth roles={['AUTHOR', 'ADMIN']}>
            <AuthorNewPage />
          </RequireAuth>
        ),
      },
      {
        path: '/author/challenges/:id',
        element: (
          <RequireAuth roles={['AUTHOR', 'ADMIN']}>
            <AuthorEditPage />
          </RequireAuth>
        ),
      },
      {
        path: '/admin',
        element: (
          <RequireAuth roles={['ADMIN']}>
            <AdminLayout />
          </RequireAuth>
        ),
        children: [
          { index: true, element: <AdminDashboardPage /> },
          { path: 'users', element: <AdminUsersPage /> },
          { path: 'teams', element: <AdminTeamsPage /> },
          { path: 'challenges', element: <AdminChallengesPage /> },
          { path: 'instances', element: <AdminInstancesPage /> },
          { path: 'attackboxes', element: <AdminAttackboxesPage /> },
          { path: 'alerts', element: <AdminAlertsPage /> },
          { path: 'announcements', element: <AdminAnnouncementsPage /> },
          { path: 'config', element: <AdminConfigPage /> },
          { path: 'audit', element: <AdminAuditPage /> },
        ],
      },
      {
        path: '/settings',
        element: (
          <RequireAuth>
            <SettingsLayout />
          </RequireAuth>
        ),
        children: [
          { index: true, element: <Navigate to="profile" replace /> },
          { path: 'profile', element: <ProfileSettings /> },
          { path: 'security', element: <SecuritySettings /> },
          { path: 'account', element: <AccountSettings /> },
        ],
      },
      {
        path: '/notifications',
        element: (
          <RequireAuth>
            <NotificationsPage />
          </RequireAuth>
        ),
      },
      {
        path: '/terminal',
        element: (
          <RequireAuth>
            <TerminalPage />
          </RequireAuth>
        ),
      },
      { path: '/privacy', element: <PrivacyPage /> },
      { path: '/terms', element: <TermsPage /> },
      { path: '*', element: <NotFoundPage /> },
    ],
  },
];
