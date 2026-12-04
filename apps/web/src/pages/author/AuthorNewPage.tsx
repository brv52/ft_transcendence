import type { AuthorChallengeView } from '@flaghub/shared';
import { useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate } from 'react-router-dom';
import { toast } from 'sonner';
import { ChallengeForm } from '@/components/author/ChallengeForm';
import { api } from '@/lib/api';
import { qk } from '@/lib/queries';

/** `/author/challenges/new`: creates a DRAFT, then continues in the editor (hints, files). */
export function AuthorNewPage() {
  const navigate = useNavigate();
  const qc = useQueryClient();
  return (
    <div className="space-y-6">
      <div>
        <Link to="/author" className="text-sm text-muted-fg hover:text-primary">
          ← My challenges
        </Link>
        <h1 className="text-2xl font-bold">New challenge</h1>
        <p className="text-sm text-muted-fg">
          Hints and attachments can be added once the draft exists.
        </p>
      </div>
      <ChallengeForm
        onSave={async (payload) => {
          const c = await api.post<AuthorChallengeView>('/author/challenges', payload);
          qc.setQueryData(qk.authorChallenge(c.id), c);
          void qc.invalidateQueries({ queryKey: qk.authorChallenges });
          toast.success('Draft created');
          navigate(`/author/challenges/${c.id}`, { replace: true });
        }}
      />
    </div>
  );
}
