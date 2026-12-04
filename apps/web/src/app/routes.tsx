import type { RouteObject } from 'react-router-dom';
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
          <GuestOnly>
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
      { path: '/privacy', element: <PrivacyPage /> },
      { path: '/terms', element: <TermsPage /> },
      { path: '*', element: <NotFoundPage /> },
    ],
  },
];
