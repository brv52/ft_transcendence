import { AdminUserCreateDto, ROLES } from '@flaghub/shared';
import { useState } from 'react';
import { z } from 'zod';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { Field, FormError } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { Select } from '@/components/ui/select';
import { applyServerErrors, useZodForm } from '@/lib/forms';

const BanForm = z.object({ reason: z.string().trim().min(1, 'Give a reason').max(500) });

export function BanDialog({
  username,
  onClose,
  onBan,
}: {
  username: string;
  onClose: () => void;
  onBan: (reason: string) => Promise<unknown>;
}) {
  const form = useZodForm(BanForm, { defaultValues: { reason: '' } });
  const { errors, isSubmitting } = form.formState;
  const submit = form.handleSubmit(async ({ reason }) => {
    try {
      await onBan(reason);
      onClose();
    } catch (err) {
      applyServerErrors(form, err);
    }
  });
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogTitle>Ban {username}?</DialogTitle>
        <DialogDescription>
          Their sessions end immediately and they cannot log in until unbanned.
        </DialogDescription>
        <form onSubmit={submit} noValidate className="space-y-4" aria-label="Ban user">
          <FormError message={errors.root?.server?.message} />
          <Field label="Reason (shown in the audit log)" error={errors.reason?.message}>
            {(a) => <Input {...a} {...form.register('reason')} />}
          </Field>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="ghost" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" variant="danger" disabled={isSubmitting}>
              Ban
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export function CreateUserDialog({
  onCreate,
}: {
  onCreate: (dto: AdminUserCreateDto) => Promise<unknown>;
}) {
  const [open, setOpen] = useState(false);
  const form = useZodForm(AdminUserCreateDto, {
    defaultValues: { email: '', username: '', password: '', role: 'PLAYER' },
  });
  const { errors, isSubmitting } = form.formState;
  const submit = form.handleSubmit(async (dto) => {
    try {
      await onCreate(dto);
      form.reset();
      setOpen(false);
    } catch (err) {
      applyServerErrors(form, err);
    }
  });
  return (
    <>
      <Button onClick={() => setOpen(true)}>New user</Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent>
          <DialogTitle>Create a user</DialogTitle>
          <DialogDescription>
            For authors or staff accounts. Share the password securely.
          </DialogDescription>
          <form onSubmit={submit} noValidate className="space-y-4" aria-label="Create user">
            <FormError message={errors.root?.server?.message} />
            <Field label="Email" error={errors.email?.message}>
              {(a) => <Input {...a} type="email" autoComplete="off" {...form.register('email')} />}
            </Field>
            <Field label="Username" error={errors.username?.message}>
              {(a) => <Input {...a} autoComplete="off" {...form.register('username')} />}
            </Field>
            <Field label="Initial password" error={errors.password?.message}>
              {(a) => (
                <Input
                  {...a}
                  type="password"
                  autoComplete="new-password"
                  {...form.register('password')}
                />
              )}
            </Field>
            <Field label="Role" error={errors.role?.message}>
              {(a) => (
                <Select {...a} {...form.register('role')}>
                  {ROLES.map((r) => (
                    <option key={r} value={r}>
                      {r[0] + r.slice(1).toLowerCase()}
                    </option>
                  ))}
                </Select>
              )}
            </Field>
            <div className="flex justify-end">
              <Button type="submit" disabled={isSubmitting}>
                Create
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>
    </>
  );
}
