import { PasswordChangeDto } from '@flaghub/shared';
import { toast } from 'sonner';
import { z } from 'zod';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Field, FormError } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { api } from '@/lib/api';
import { applyServerErrors, useZodForm } from '@/lib/forms';
import { useQueryClient } from '@tanstack/react-query';
import { qk } from '@/lib/queries';

const Form = PasswordChangeDto.innerType()
  .extend({ confirm: z.string() })
  .refine((v) => v.currentPassword !== v.newPassword, {
    message: 'New password must differ from the current one',
    path: ['newPassword'],
  })
  .refine((v) => v.newPassword === v.confirm, {
    message: 'Passwords do not match',
    path: ['confirm'],
  });

export function PasswordCard() {
  const qc = useQueryClient();
  const form = useZodForm(Form, {
    defaultValues: { currentPassword: '', newPassword: '', confirm: '' },
  });
  const { errors, isSubmitting } = form.formState;
  const onSubmit = form.handleSubmit(async ({ currentPassword, newPassword }) => {
    try {
      await api.post('/auth/password', { currentPassword, newPassword });
      form.reset();
      toast.success('Password changed', { description: 'Your other sessions were signed out.' });
      void qc.invalidateQueries({ queryKey: qk.sessions });
    } catch (err) {
      applyServerErrors(form, err);
    }
  });
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">Password</CardTitle>
        <CardDescription>Changing it signs out every other session.</CardDescription>
      </CardHeader>
      <CardContent>
        <form
          onSubmit={onSubmit}
          noValidate
          className="max-w-sm space-y-4"
          aria-label="Change password"
        >
          <FormError message={errors.root?.server?.message} />
          <Field label="Current password" error={errors.currentPassword?.message}>
            {(a) => (
              <Input
                {...a}
                type="password"
                autoComplete="current-password"
                {...form.register('currentPassword')}
              />
            )}
          </Field>
          <Field
            label="New password"
            error={errors.newPassword?.message}
            hint="At least 10 characters, with upper- and lowercase letters and a digit."
          >
            {(a) => (
              <Input
                {...a}
                type="password"
                autoComplete="new-password"
                {...form.register('newPassword')}
              />
            )}
          </Field>
          <Field label="Confirm new password" error={errors.confirm?.message}>
            {(a) => (
              <Input
                {...a}
                type="password"
                autoComplete="new-password"
                {...form.register('confirm')}
              />
            )}
          </Field>
          <Button type="submit" disabled={isSubmitting}>
            Change password
          </Button>
        </form>
      </CardContent>
    </Card>
  );
}
