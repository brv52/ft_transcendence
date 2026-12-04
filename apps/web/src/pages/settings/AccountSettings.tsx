import { DeleteAccountDto } from '@flaghub/shared';
import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { toast } from 'sonner';
import { ConfirmDialog } from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Field, FormError } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { api } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { applyServerErrors, useZodForm } from '@/lib/forms';

/** Account deletion (GDPR right to erasure, §15.4): password-confirmed, anonymises the user. */
export function AccountSettings() {
  const { me, forget } = useAuth();
  const navigate = useNavigate();
  const form = useZodForm(DeleteAccountDto, { defaultValues: { password: '' } });
  const { errors, isSubmitting } = form.formState;
  const [pending, setPending] = useState<{ password: string } | null>(null);
  const deleted = useRef(false);
  useEffect(
    () => () => {
      if (deleted.current) forget();
    },
    [forget],
  );
  const onSubmit = form.handleSubmit((dto) => setPending(dto));
  const confirmDelete = async (dto: { password: string }) => {
    setPending(null);
    try {
      await api.delete('/users/me', { body: dto });
      // Navigation runs in a transition; the session is dropped on unmount (below) so the
      // auth guard never sees a guest on this page and bounces to /login.
      deleted.current = true;
      toast.success('Your account was deleted');
      navigate('/', { replace: true });
    } catch (err) {
      applyServerErrors(form, err);
    }
  };
  return (
    <Card className="border-danger/40">
      <CardHeader>
        <CardTitle className="text-base text-danger">Delete account</CardTitle>
        <CardDescription>
          Your personal data (email, profile, avatar, notifications, sessions) is erased and your
          name is replaced with an anonymous one. Solves stay with your team so the scoreboard
          remains correct.
          {me?.team?.role === 'CAPTAIN' && ' Captaincy passes to another member.'}
        </CardDescription>
      </CardHeader>
      <CardContent>
        <form
          onSubmit={onSubmit}
          noValidate
          className="max-w-sm space-y-4"
          aria-label="Delete account"
        >
          <FormError message={errors.root?.server?.message} />
          <Field label="Confirm with your password" error={errors.password?.message}>
            {(a) => (
              <Input
                {...a}
                type="password"
                autoComplete="current-password"
                {...form.register('password')}
              />
            )}
          </Field>
          <Button type="submit" variant="danger" disabled={isSubmitting}>
            Delete my account
          </Button>
        </form>
        {pending && (
          <ConfirmDialog
            open
            onOpenChange={(o) => !o && setPending(null)}
            title="Delete your account permanently?"
            description="This cannot be undone."
            confirmLabel="Delete account"
            danger
            onConfirm={() => void confirmDelete(pending)}
          />
        )}
      </CardContent>
    </Card>
  );
}
