import type { AuthorChallengeView } from '@flaghub/shared';
import { useQueryClient } from '@tanstack/react-query';
import { Lock, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { toast } from 'sonner';
import { ChallengeForm } from '@/components/author/ChallengeForm';
import { ChecksPanel } from '@/components/author/ChecksPanel';
import { DeployEditor } from '@/components/author/DeployEditor';
import { FilesEditor } from '@/components/author/FilesEditor';
import { FlagsEditor } from '@/components/author/FlagsEditor';
import { HintsEditor } from '@/components/author/HintsEditor';
import { StateActions } from '@/components/author/StateActions';
import { StateBadge } from '@/components/author/StateBadge';
import { ConfirmDialog } from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import { PageSpinner } from '@/components/ui/spinner';
import { ApiError, api, errorMessage } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { qk, useAuthorChallenge } from '@/lib/queries';
import { NotFoundPage } from '../NotFoundPage';

/** `/author/challenges/:id`: editor, hints, files and lifecycle actions. */
export function AuthorEditPage() {
  const { id } = useParams<{ id: string }>();
  const { hasRole } = useAuth();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const q = useAuthorChallenge(id);
  const [confirmDelete, setConfirmDelete] = useState(false);

  if (q.isPending) return <PageSpinner />;
  if (q.isError) {
    if (q.error instanceof ApiError && q.error.status === 404) return <NotFoundPage />;
    return (
      <p role="alert" className="text-danger">
        {errorMessage(q.error)}
      </p>
    );
  }
  const c = q.data;
  const isAdmin = hasRole('ADMIN');
  const locked = !isAdmin && (c.state === 'PUBLISHED' || c.state === 'ARCHIVED');
  const canDelete = isAdmin || c.state === 'DRAFT';

  const save = async (payload: Record<string, unknown>) => {
    const next = await api.patch<AuthorChallengeView>(`/author/challenges/${c.id}`, payload);
    qc.setQueryData(qk.authorChallenge(c.id), next);
    void qc.invalidateQueries({ queryKey: qk.authorChallenges });
    if (next.state === 'PUBLISHED') void qc.invalidateQueries({ queryKey: qk.challenges });
    toast.success('Challenge saved');
  };
  const remove = async () => {
    try {
      await api.delete(`/author/challenges/${c.id}`);
      void qc.invalidateQueries({ queryKey: ['author'] });
      toast.success(`${c.title} deleted`);
      navigate('/author', { replace: true });
    } catch (err) {
      toast.error(errorMessage(err));
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-1">
          <Link to="/author" className="text-sm text-muted-fg hover:text-primary">
            ← Challenges
          </Link>
          <h1 className="flex flex-wrap items-center gap-2 text-2xl font-bold">
            {c.title} <StateBadge state={c.state} />
          </h1>
          <p className="text-xs text-muted-fg">
            {c.author ? `by ${c.author.username} · ` : ''}updated{' '}
            {new Date(c.updatedAt).toLocaleString()}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <StateActions challenge={c} />
          {canDelete && (
            <Button size="sm" variant="outline" onClick={() => setConfirmDelete(true)}>
              <Trash2 className="h-4 w-4 text-danger" aria-hidden /> Delete
            </Button>
          )}
        </div>
      </div>
      {locked && (
        <p
          className="flex items-center gap-2 rounded-md border border-border bg-muted/50 p-3 text-sm"
          role="status"
        >
          <Lock className="h-4 w-4" aria-hidden /> This challenge is {c.state.toLowerCase()}; only
          an admin can change it.
        </p>
      )}
      <ChallengeForm key={c.updatedAt} challenge={c} disabled={locked} onSave={save} />
      <FlagsEditor challengeId={c.id} flags={c.flags} disabled={locked} />
      <div className="grid gap-6 lg:grid-cols-2">
        <DeployEditor challenge={c} disabled={locked} />
        <ChecksPanel challengeId={c.id} hasChecker={c.hasChecker} disabled={locked} />
      </div>
      <div className="grid gap-6 lg:grid-cols-2">
        <HintsEditor challengeId={c.id} hints={c.hints} disabled={locked} />
        <FilesEditor challengeId={c.id} files={c.files} disabled={locked} />
      </div>
      {confirmDelete && (
        <ConfirmDialog
          open
          onOpenChange={setConfirmDelete}
          title={`Delete ${c.title}?`}
          description={
            c.state === 'DRAFT'
              ? 'The draft, its hints and files are removed.'
              : 'Its solves are removed too and scores are recomputed.'
          }
          confirmLabel="Delete"
          danger
          onConfirm={() => void remove()}
        />
      )}
    </div>
  );
}
