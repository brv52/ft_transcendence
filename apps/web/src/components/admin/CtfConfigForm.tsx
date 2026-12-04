import type { AdminCtfConfig } from '@flaghub/shared';
import { useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { z } from 'zod';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Checkbox } from '@/components/ui/checkbox';
import { Field, FormError } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { ak } from '@/lib/admin-queries';
import { api } from '@/lib/api';
import { fromLocalInput, toLocalInput } from '@/lib/datetime';
import { applyServerErrors, useZodForm } from '@/lib/forms';
import { qk } from '@/lib/queries';

const ms = (v: string) => (v ? new Date(v).getTime() : null);

/** Same ordering rules as CtfConfigUpdateDto, on local datetime strings. */
const Form = z
  .object({
    name: z.string().trim().min(1, 'Required').max(80),
    startsAt: z.string(),
    endsAt: z.string(),
    freezeAt: z.string(),
    registrationOpen: z.boolean(),
    maxTeamSize: z.number({ invalid_type_error: 'Required' }).int().min(1).max(50),
  })
  .superRefine((v, ctx) => {
    const [s, e, f] = [ms(v.startsAt), ms(v.endsAt), ms(v.freezeAt)];
    if (s !== null && e !== null && s >= e)
      ctx.addIssue({ code: 'custom', path: ['endsAt'], message: 'Must be after startsAt' });
    if (f !== null && s !== null && f < s)
      ctx.addIssue({ code: 'custom', path: ['freezeAt'], message: 'Must be after startsAt' });
    if (f !== null && e !== null && f > e)
      ctx.addIssue({ code: 'custom', path: ['freezeAt'], message: 'Must be before endsAt' });
  });

export function CtfConfigForm({ config }: { config: AdminCtfConfig }) {
  const qc = useQueryClient();
  const form = useZodForm(Form, {
    defaultValues: {
      name: config.name,
      startsAt: toLocalInput(config.startsAt),
      endsAt: toLocalInput(config.endsAt),
      freezeAt: toLocalInput(config.freezeAt),
      registrationOpen: config.registrationOpen,
      maxTeamSize: config.maxTeamSize,
    },
  });
  const { errors, isSubmitting, isDirty } = form.formState;
  const submit = form.handleSubmit(async (v) => {
    try {
      await api.patch('/admin/config', {
        name: v.name,
        startsAt: fromLocalInput(v.startsAt),
        endsAt: fromLocalInput(v.endsAt),
        freezeAt: fromLocalInput(v.freezeAt),
        registrationOpen: v.registrationOpen,
        maxTeamSize: v.maxTeamSize,
      });
      form.reset(v);
      toast.success('CTF settings saved');
      void qc.invalidateQueries({ queryKey: ak.config });
      void qc.invalidateQueries({ queryKey: qk.ctf });
    } catch (err) {
      applyServerErrors(form, err);
    }
  });
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">Event</CardTitle>
        <CardDescription>
          Times are in your local time zone. Leave a date empty for “no limit”.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <form
          onSubmit={submit}
          noValidate
          className="grid gap-4 sm:grid-cols-2"
          aria-label="CTF settings"
        >
          <div className="sm:col-span-2">
            <FormError message={errors.root?.server?.message} />
          </div>
          <Field label="Event name" error={errors.name?.message}>
            {(a) => <Input {...a} {...form.register('name')} />}
          </Field>
          <Field label="Max team size" error={errors.maxTeamSize?.message}>
            {(a) => (
              <Input
                {...a}
                type="number"
                {...form.register('maxTeamSize', { valueAsNumber: true })}
              />
            )}
          </Field>
          <Field label="Starts at" error={errors.startsAt?.message}>
            {(a) => <Input {...a} type="datetime-local" {...form.register('startsAt')} />}
          </Field>
          <Field label="Ends at" error={errors.endsAt?.message}>
            {(a) => <Input {...a} type="datetime-local" {...form.register('endsAt')} />}
          </Field>
          <Field
            label="Scoreboard freeze"
            error={errors.freezeAt?.message}
            hint="Players stop seeing score changes after this."
          >
            {(a) => <Input {...a} type="datetime-local" {...form.register('freezeAt')} />}
          </Field>
          <div className="flex items-center gap-2 self-end pb-2">
            <Checkbox
              id="reg-open"
              checked={form.watch('registrationOpen')}
              onCheckedChange={(v) =>
                form.setValue('registrationOpen', v === true, { shouldDirty: true })
              }
            />
            <Label htmlFor="reg-open">Registration open</Label>
          </div>
          <div className="sm:col-span-2">
            <Button type="submit" disabled={isSubmitting || !isDirty}>
              Save settings
            </Button>
          </div>
        </form>
      </CardContent>
    </Card>
  );
}
