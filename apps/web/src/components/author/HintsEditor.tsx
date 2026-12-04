import { type AuthorHintView, HintUpsertDto } from '@flaghub/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Pencil, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Field, FormError } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { api, errorMessage } from '@/lib/api';
import { applyServerErrors, useZodForm } from '@/lib/forms';
import { qk } from '@/lib/queries';

function HintForm({
  hint,
  label,
  onSubmit,
  onCancel,
}: {
  hint?: AuthorHintView;
  label: string;
  onSubmit: (dto: HintUpsertDto) => Promise<unknown>;
  onCancel?: () => void;
}) {
  const form = useZodForm(HintUpsertDto, {
    defaultValues: { content: hint?.content ?? '', cost: hint?.cost ?? 0, order: hint?.order ?? 0 },
  });
  const { errors, isSubmitting } = form.formState;
  const submit = form.handleSubmit(async (dto) => {
    try {
      await onSubmit(dto);
      if (!hint) form.reset({ content: '', cost: 0, order: dto.order + 1 });
    } catch (err) {
      applyServerErrors(form, err);
    }
  });
  return (
    <form onSubmit={submit} noValidate className="space-y-3" aria-label={label}>
      <FormError message={errors.root?.server?.message} />
      <Field label="Hint" error={errors.content?.message}>
        {(a) => <Textarea {...a} rows={2} {...form.register('content')} />}
      </Field>
      <div className="flex flex-wrap items-end gap-3">
        <Field label="Cost (points)" error={errors.cost?.message}>
          {(a) => (
            <Input
              {...a}
              type="number"
              className="w-28"
              {...form.register('cost', { valueAsNumber: true })}
            />
          )}
        </Field>
        <Field label="Order" error={errors.order?.message}>
          {(a) => (
            <Input
              {...a}
              type="number"
              className="w-20"
              {...form.register('order', { valueAsNumber: true })}
            />
          )}
        </Field>
        <Button type="submit" disabled={isSubmitting}>
          {label}
        </Button>
        {onCancel && (
          <Button type="button" variant="ghost" onClick={onCancel}>
            Cancel
          </Button>
        )}
      </div>
    </form>
  );
}

export function HintsEditor({
  challengeId,
  hints,
  disabled,
}: {
  challengeId: string;
  hints: AuthorHintView[];
  disabled?: boolean;
}) {
  const qc = useQueryClient();
  const [editing, setEditing] = useState<string | null>(null);
  const refresh = () => qc.invalidateQueries({ queryKey: qk.authorChallenge(challengeId) });
  const remove = useMutation({
    mutationFn: (id: string) => api.delete(`/author/hints/${id}`),
    onSuccess: refresh,
    onError: (err) => toast.error(errorMessage(err)),
  });
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">Hints ({hints.length})</CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        {hints.length > 0 && (
          <ol className="space-y-2" aria-label="Hints">
            {hints.map((h) =>
              editing === h.id ? (
                <li key={h.id} className="rounded-md border border-border p-3">
                  <HintForm
                    hint={h}
                    label="Save hint"
                    onSubmit={async (dto) => {
                      await api.patch(`/author/hints/${h.id}`, dto);
                      setEditing(null);
                      await refresh();
                    }}
                    onCancel={() => setEditing(null)}
                  />
                </li>
              ) : (
                <li
                  key={h.id}
                  className="flex items-start gap-2 rounded-md border border-border p-3 text-sm"
                >
                  <span className="font-mono text-xs text-muted-fg">#{h.order}</span>
                  <p className="min-w-0 flex-1 whitespace-pre-line">{h.content}</p>
                  <span className="text-xs text-muted-fg">
                    {h.cost ? `−${h.cost} pts` : 'free'}
                  </span>
                  {!disabled && (
                    <>
                      <Button
                        size="icon"
                        variant="ghost"
                        onClick={() => setEditing(h.id)}
                        aria-label={`Edit hint ${h.order}`}
                      >
                        <Pencil className="h-4 w-4" aria-hidden />
                      </Button>
                      <Button
                        size="icon"
                        variant="ghost"
                        onClick={() => remove.mutate(h.id)}
                        aria-label={`Delete hint ${h.order}`}
                      >
                        <Trash2 className="h-4 w-4 text-danger" aria-hidden />
                      </Button>
                    </>
                  )}
                </li>
              ),
            )}
          </ol>
        )}
        {!disabled && (
          <HintForm
            label="Add hint"
            onSubmit={async (dto) => {
              await api.post(`/author/challenges/${challengeId}/hints`, dto);
              await refresh();
            }}
          />
        )}
      </CardContent>
    </Card>
  );
}
