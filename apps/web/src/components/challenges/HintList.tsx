import type { ChallengeDetail, HintUnlockResult, HintView } from '@flaghub/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Lightbulb, Lock } from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';
import { Markdown } from '@/components/Markdown';
import { ConfirmDialog } from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import { api, errorMessage } from '@/lib/api';
import { qk } from '@/lib/queries';
import { pts } from './meta';

export function HintList({
  challengeId,
  hints,
  canUnlock,
}: {
  challengeId: string;
  hints: HintView[];
  canUnlock: boolean;
}) {
  const qc = useQueryClient();
  const [pending, setPending] = useState<HintView | null>(null);
  const unlock = useMutation({
    mutationFn: (hintId: string) => api.post<HintUnlockResult>(`/hints/${hintId}/unlock`),
    onSuccess: (r) => {
      qc.setQueryData<ChallengeDetail>(
        qk.challenge(challengeId),
        (d) =>
          d && {
            ...d,
            hints: d.hints.map((h) =>
              h.id === r.id
                ? { id: h.id, order: h.order, cost: h.cost, unlocked: true, content: r.content }
                : h,
            ),
          },
      );
      if (r.cost > 0 && !r.alreadyUnlocked) void qc.invalidateQueries({ queryKey: qk.scoreboard });
    },
    onError: (err) => toast.error(errorMessage(err)),
  });

  if (hints.length === 0) return null;
  return (
    <section aria-labelledby="hints-heading" className="space-y-2">
      <h3 id="hints-heading" className="text-sm font-semibold">
        Hints
      </h3>
      <ul className="space-y-2">
        {hints.map((h, i) => (
          <li key={h.id} className="rounded-md border border-border p-3">
            {h.unlocked ? (
              <div className="flex gap-2">
                <Lightbulb className="mt-0.5 h-4 w-4 shrink-0 text-warning" aria-hidden />
                <div className="min-w-0 flex-1">
                  <p className="mb-1 text-xs text-muted-fg">Hint {i + 1}</p>
                  <Markdown>{h.content}</Markdown>
                </div>
              </div>
            ) : (
              <div className="flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-2 text-sm text-muted-fg">
                  <Lock className="h-4 w-4" aria-hidden /> Hint {i + 1}
                </span>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={!canUnlock || unlock.isPending}
                  onClick={() => setPending(h)}
                >
                  Unlock ({h.cost > 0 ? `−${pts(h.cost)}` : 'free'})
                </Button>
              </div>
            )}
          </li>
        ))}
      </ul>
      <ConfirmDialog
        open={!!pending}
        onOpenChange={(o) => !o && setPending(null)}
        title="Unlock this hint?"
        description={
          pending && pending.cost > 0
            ? `Your team loses ${pts(pending.cost)}. This cannot be undone.`
            : 'This hint is free.'
        }
        confirmLabel="Unlock"
        onConfirm={() => pending && unlock.mutate(pending.id)}
      />
    </section>
  );
}
