import { Crown } from 'lucide-react';
import { Link, useParams } from 'react-router-dom';
import { Avatar } from '@/components/Avatar';
import { SolveTable } from '@/components/teams/SolveTable';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { PageSpinner } from '@/components/ui/spinner';
import { ApiError, errorMessage } from '@/lib/api';
import { useTeam } from '@/lib/queries';
import { NotFoundPage } from './NotFoundPage';

/** `/teams/:slug`: public team page. */
export function TeamPage() {
  const { slug } = useParams<{ slug: string }>();
  const team = useTeam(slug);
  if (team.isPending) return <PageSpinner />;
  if (team.isError) {
    if (team.error instanceof ApiError && team.error.status === 404) return <NotFoundPage />;
    return (
      <p role="alert" className="text-danger">
        {errorMessage(team.error)}
      </p>
    );
  }
  const t = team.data;
  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center gap-4">
        <Avatar name={t.name} url={t.avatarUrl} size="xl" />
        <div className="space-y-1">
          <h1 className="text-2xl font-bold">{t.name}</h1>
          {t.description && <p className="text-muted-fg">{t.description}</p>}
          <p className="flex gap-4 text-sm">
            <span>{t.rank ? `Rank #${t.rank}` : 'Unranked'}</span>
            <span className="font-mono font-semibold">{t.score} pts</span>
            <span className="text-muted-fg">
              since {new Date(t.createdAt).toLocaleDateString()}
            </span>
          </p>
        </div>
      </div>
      <div className="grid gap-6 lg:grid-cols-[18rem_1fr]">
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Members ({t.members.length})</CardTitle>
          </CardHeader>
          <CardContent>
            <ul className="space-y-3">
              {t.members.map((m) => (
                <li key={m.id} className="flex items-center gap-2">
                  <Avatar name={m.username} url={m.avatarUrl} />
                  <Link
                    to={`/users/${m.username}`}
                    className="flex-1 truncate font-medium hover:text-primary"
                  >
                    {m.username}
                  </Link>
                  {m.role === 'CAPTAIN' && (
                    <Badge variant="primary">
                      <Crown className="h-3 w-3" aria-hidden /> Captain
                    </Badge>
                  )}
                </li>
              ))}
            </ul>
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Solves ({t.solves.length})</CardTitle>
          </CardHeader>
          <CardContent>
            <SolveTable solves={t.solves} showUser />
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
