import { useQueryClient } from '@tanstack/react-query';
import { useAuth } from './auth';

/** After any change of team: who I am, my team and team-scoped data all change. */
export function useTeamChanged() {
  const qc = useQueryClient();
  const { reloadMe } = useAuth();
  return async () => {
    await reloadMe();
    for (const queryKey of [['team'], ['challenges'], ['scoreboard'], ['instances']])
      void qc.invalidateQueries({ queryKey });
  };
}
