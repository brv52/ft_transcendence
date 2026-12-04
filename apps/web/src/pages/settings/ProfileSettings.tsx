import { Username } from '@flaghub/shared';
import { useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { z } from 'zod';
import { AvatarUpload } from '@/components/upload/AvatarUpload';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Field, FormError } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { api } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { applyServerErrors, useZodForm } from '@/lib/forms';

const Form = z.object({
  username: Username,
  bio: z.string().max(280, 'At most 280 characters'),
  // Empty clears the country; otherwise the shared ISO alpha-2 rule.
  country: z
    .string()
    .regex(/^([A-Za-z]{2})?$/, 'ISO 3166-1 alpha-2 code')
    .transform((s) => s.toUpperCase()),
});

export function ProfileSettings() {
  const { me, reloadMe } = useAuth();
  const qc = useQueryClient();
  const u = me!.user;
  const form = useZodForm(Form, {
    defaultValues: { username: u.username, bio: u.bio ?? '', country: u.country ?? '' },
  });
  const { errors, isSubmitting, isDirty } = form.formState;
  const refresh = async () => {
    await reloadMe();
    void qc.invalidateQueries({ queryKey: ['profile'] });
  };
  const onSubmit = form.handleSubmit(async (v) => {
    const dto: Record<string, unknown> = {};
    if (v.username !== u.username) dto.username = v.username;
    if (v.bio !== (u.bio ?? '')) dto.bio = v.bio || null;
    if (v.country !== (u.country ?? '')) dto.country = v.country || null;
    try {
      await api.patch('/users/me', dto);
      form.reset({ ...v, country: v.country });
      toast.success('Profile saved');
      await refresh();
    } catch (err) {
      applyServerErrors(form, err);
    }
  });
  const bioLen = form.watch('bio').length;
  return (
    <div className="space-y-6">
      <Card>
        <CardHeader>
          <CardTitle className="text-base">Avatar</CardTitle>
        </CardHeader>
        <CardContent>
          <AvatarUpload
            name={u.username}
            url={u.avatarUrl}
            base="/users/me"
            kind="USER_AVATAR"
            onChange={refresh}
          />
        </CardContent>
      </Card>
      <Card>
        <CardHeader>
          <CardTitle className="text-base">Public profile</CardTitle>
        </CardHeader>
        <CardContent>
          <form onSubmit={onSubmit} noValidate className="max-w-md space-y-4" aria-label="Profile">
            <FormError message={errors.root?.server?.message} />
            <Field label="Username" error={errors.username?.message}>
              {(a) => <Input {...a} autoComplete="username" {...form.register('username')} />}
            </Field>
            <Field label="Bio" error={errors.bio?.message} hint={`${bioLen}/280`}>
              {(a) => <Textarea {...a} rows={3} {...form.register('bio')} />}
            </Field>
            <Field label="Country (2-letter code)" error={errors.country?.message}>
              {(a) => (
                <Input
                  {...a}
                  maxLength={2}
                  className="w-20 uppercase"
                  {...form.register('country')}
                />
              )}
            </Field>
            <p className="text-xs text-muted-fg">Email: {u.email} (not shown publicly)</p>
            <Button type="submit" disabled={isSubmitting || !isDirty}>
              Save profile
            </Button>
          </form>
        </CardContent>
      </Card>
    </div>
  );
}
