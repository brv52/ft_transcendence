import { ManageTeam } from '@/components/teams/ManageTeam';
import { NoTeam } from '@/components/teams/NoTeam';
import { PageSpinner } from '@/components/ui/spinner';
import { errorMessage } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { useTeam } from '@/lib/queries';

/** `/team`: create/join when teamless, otherwise members, invites and captain settings. */
export function MyTeamPage() {
  const { me } = useAuth();
  const team = useTeam(me?.team?.slug);
  if (!me?.team) return <NoTeam />;
  if (team.isPending) return <PageSpinner />;
  if (team.isError)
    return (
      <p role="alert" className="text-danger">
        {errorMessage(team.error)}
      </p>
    );
  return <ManageTeam key={team.data.id} team={team.data} />;
}
