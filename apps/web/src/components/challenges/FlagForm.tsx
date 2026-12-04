import { FlagSubmitDto, type SubmitResult } from '@flaghub/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Flag } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Field, FormError } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { api } from '@/lib/api';
import { applyServerErrors, useZodForm } from '@/lib/forms';
import { pts } from './meta';

export function FlagForm({
  challengeId,
  flagFormat,
}: {
  challengeId: string;
  flagFormat: string | null;
}) {
  const qc = useQueryClient();
  const form = useZodForm(FlagSubmitDto, { defaultValues: { flag: '' } });
  const submit = useMutation({
    mutationFn: (dto: FlagSubmitDto) =>
      api.post<SubmitResult>(`/challenges/${challengeId}/submit`, dto),
  });
  const onSubmit = form.handleSubmit(async (dto) => {
    try {
      const r = await submit.mutateAsync({ flag: dto.flag.trim() });
      if (!r.correct) {
        form.setError('flag', { message: 'Incorrect flag' });
        return;
      }
      form.reset();
      if (r.alreadySolved) toast.info('Correct — your team had already solved this one.');
      else if (r.points === undefined) toast.success('Correct flag (admin test, not scored).');
      else
        toast.success(
          r.firstBlood ? `First blood! +${pts(r.points)}` : `Correct! +${pts(r.points)}`,
        );
      void qc.invalidateQueries({ queryKey: ['challenges'] });
      void qc.invalidateQueries({ queryKey: ['scoreboard'] });
      void qc.invalidateQueries({ queryKey: ['me'] });
    } catch (err) {
      applyServerErrors(form, err);
    }
  });
  const { errors } = form.formState;
  return (
    <form onSubmit={onSubmit} noValidate className="space-y-2" aria-label="Submit flag">
      <FormError message={errors.root?.server?.message} />
      <Field
        label="Flag"
        error={errors.flag?.message}
        hint={flagFormat ? `Format: ${flagFormat}` : undefined}
      >
        {(a11y) => (
          <div className="flex gap-2">
            <Input
              {...a11y}
              {...form.register('flag')}
              autoComplete="off"
              spellCheck={false}
              placeholder={flagFormat ?? 'flag{...}'}
              className="font-mono"
            />
            <Button type="submit" disabled={form.formState.isSubmitting}>
              <Flag className="h-4 w-4" aria-hidden /> Submit
            </Button>
          </div>
        )}
      </Field>
    </form>
  );
}
