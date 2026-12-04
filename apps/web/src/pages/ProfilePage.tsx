import { Crown, Shield } from 'lucide-react';
import { Link, useParams } from 'react-router-dom';
import { Avatar } from '@/components/Avatar';
import { BadgesGrid } from '@/components/gamification/BadgesGrid';
import { LevelBar } from '@/components/gamification/LevelBar';
import { SolveTable } from '@/components/teams/SolveTable';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { PageSpinner } from '@/components/ui/spinner';
import { ApiError, errorMessage } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { useAchievements, useProfile, useProgress } from '@/lib/queries';
import { NotFoundPage } from './NotFoundPage';

const REASON: Record<string, string> = {
  SOLVE: 'Solve',
  FIRST_BLOOD: 'First blood',
  ACHIEVEMENT: 'Achievement',
};

function RecentXp() {
  const q = useProgress(true);
  if (!q.data?.recentXp.length) return null;
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">Recent XP</CardTitle>
      </CardHeader>
      <CardContent>
        <ul className="space-y-1 text-sm">
          {q.data.recentXp.map((e) => (
            <li
              key={`${e.createdAt}-${e.reason}-${e.refId}`}
              className="flex justify-between gap-2"
            >
              <span>{REASON[e.reason] ?? e.reason}</span>
              <span className="font-mono text-primary">+{e.amount}</span>
            </li>
          ))}
        </ul>
      </CardContent>
    </Card>
  );
}

/** `/users/:username`: public profile with level, badges and solves. */
export function ProfilePage() {
  const { username } = useParams<{ username: string }>();
  const { me } = useAuth();
  const profile = useProfile(username);
  const all = useAchievements();
  if (profile.isPending) return <PageSpinner />;
  if (profile.isError) {
    if (profile.error instanceof ApiError && profile.error.status === 404) return <NotFoundPage />;
    return (
      <p role="alert" className="text-danger">
        {errorMessage(profile.error)}
      </p>
    );
  }
  const u = profile.data;
  const isMe = me?.user.id === u.id;
  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center gap-4">
        <Avatar name={u.username} url={u.avatarUrl} size="xl" />
        <div className="min-w-0 flex-1 space-y-2">
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-2xl font-bold">{u.username}</h1>
            {u.role !== 'PLAYER' && (
              <Badge variant="outline">
                <Shield className="h-3 w-3" aria-hidden /> {u.role === 'ADMIN' ? 'Admin' : 'Author'}
              </Badge>
            )}
            {u.country && <Badge variant="outline">{u.country}</Badge>}
          </div>
          {u.bio && <p className="whitespace-pre-line text-muted-fg">{u.bio}</p>}
          <p className="text-sm text-muted-fg">
            {u.team ? (
              <>
                {u.team.role === 'CAPTAIN' && (
                  <Crown className="mr-1 inline h-3.5 w-3.5" aria-label="Captain of" />
                )}
                <Link
                  to={`/teams/${u.team.slug}`}
                  className="font-medium text-fg hover:text-primary"
                >
                  {u.team.name}
                </Link>
                {' · '}
              </>
            ) : null}
            Joined {new Date(u.createdAt).toLocaleDateString()}
          </p>
          <div className="max-w-sm">
            <LevelBar progress={u} />
          </div>
        </div>
        {isMe && (
          <Link to="/settings/profile" className="text-sm text-primary hover:underline">
            Edit profile
          </Link>
        )}
      </div>
      <section aria-labelledby="badges-heading" className="space-y-3">
        <h2 id="badges-heading" className="text-lg font-semibold">
          Achievements ({u.achievements.length}
          {all.data ? ` / ${all.data.length}` : ''})
        </h2>
        <BadgesGrid all={all.data} unlocked={u.achievements} />
      </section>
      <div className={isMe ? 'grid gap-6 lg:grid-cols-[1fr_18rem]' : ''}>
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Solves ({u.solves.length})</CardTitle>
          </CardHeader>
          <CardContent>
            <SolveTable solves={u.solves} />
          </CardContent>
        </Card>
        {isMe && <RecentXp />}
      </div>
    </div>
  );
}
