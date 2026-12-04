import { type AuthorChallengeView, canTransition, type ChallengeState } from '@flaghub/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Archive, Send, Undo2, Upload } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { api, errorMessage } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { qk } from '@/lib/queries';

const ADMIN_ACTIONS: {
  to: 'PUBLISHED' | 'ARCHIVED' | 'DRAFT';
  label: string;
  icon: typeof Send;
}[] = [
  { to: 'PUBLISHED', label: 'Publish', icon: Upload },
  { to: 'DRAFT', label: 'Back to draft', icon: Undo2 },
  { to: 'ARCHIVED', label: 'Archive', icon: Archive },
];

/** Lifecycle buttons: authors submit DRAFT → REVIEW; admins publish, archive or reset to draft. */
export function StateActions({ challenge: c }: { challenge: AuthorChallengeView }) {
  const qc = useQueryClient();
  const { hasRole } = useAuth();
  const isAdmin = hasRole('ADMIN');
  const refresh = () => {
    void qc.invalidateQueries({ queryKey: ['author'] });
    void qc.invalidateQueries({ queryKey: ['admin'] });
    void qc.invalidateQueries({ queryKey: qk.challenges });
  };
  const submit = useMutation({
    mutationFn: () => api.post(`/author/challenges/${c.id}/submit-review`),
    onSuccess: () => {
      toast.success('Submitted for review', { description: 'An admin will look at it.' });
      refresh();
    },
    onError: (err) => toast.error(errorMessage(err)),
  });
  const move = useMutation({
    mutationFn: (to: ChallengeState) => api.post(`/admin/challenges/${c.id}/state`, { state: to }),
    onSuccess: (_r, to) => {
      toast.success(
        `${c.title}: ${to === 'PUBLISHED' ? 'published' : to === 'ARCHIVED' ? 'archived' : 'moved back to draft'}`,
      );
      refresh();
    },
    onError: (err) => toast.error(errorMessage(err)),
  });
  return (
    <div className="flex flex-wrap gap-2">
      {canTransition('author', c.state, 'REVIEW') && (
        <Button size="sm" onClick={() => submit.mutate()} disabled={submit.isPending}>
          <Send className="h-4 w-4" aria-hidden /> Submit for review
        </Button>
      )}
      {isAdmin &&
        ADMIN_ACTIONS.filter((a) => canTransition('admin', c.state, a.to)).map((a) => (
          <Button
            key={a.to}
            size="sm"
            variant={a.to === 'PUBLISHED' ? 'default' : 'outline'}
            onClick={() => move.mutate(a.to)}
            disabled={move.isPending}
          >
            <a.icon className="h-4 w-4" aria-hidden /> {a.label}
          </Button>
        ))}
    </div>
  );
}
