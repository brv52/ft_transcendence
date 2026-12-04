import { JoinTeamDto, TeamCreateDto } from '@flaghub/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Check, X } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Field, FormError } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { api, errorMessage } from '@/lib/api';
import { applyServerErrors, useZodForm } from '@/lib/forms';
import { qk, useMyInvites } from '@/lib/queries';
import { useTeamChanged } from '@/lib/teams';

function CreateTeam() {
  const changed = useTeamChanged();
  const form = useZodForm(TeamCreateDto, { defaultValues: { name: '', description: '' } });
  const { errors, isSubmitting } = form.formState;
  const onSubmit = form.handleSubmit(async (dto) => {
    try {
      await api.post('/teams', { ...dto, description: dto.description || undefined });
      toast.success(`Team ${dto.name} created`);
      await changed();
    } catch (err) {
      applyServerErrors(form, err);
    }
  });
  return (
    <Card>
      <CardHeader>
        <CardTitle>Create a team</CardTitle>
        <CardDescription>You become its captain and can invite others.</CardDescription>
      </CardHeader>
      <CardContent>
        <form onSubmit={onSubmit} noValidate className="space-y-4" aria-label="Create a team">
          <FormError message={errors.root?.server?.message} />
          <Field label="Team name" error={errors.name?.message}>
            {(a) => <Input {...a} {...form.register('name')} autoComplete="off" />}
          </Field>
          <Field label="Description (optional)" error={errors.description?.message}>
            {(a) => <Input {...a} {...form.register('description')} autoComplete="off" />}
          </Field>
          <Button type="submit" disabled={isSubmitting}>
            Create team
          </Button>
        </form>
      </CardContent>
    </Card>
  );
}

function JoinTeam() {
  const changed = useTeamChanged();
  const form = useZodForm(JoinTeamDto, { defaultValues: { inviteCode: '' } });
  const { errors, isSubmitting } = form.formState;
  const onSubmit = form.handleSubmit(async (dto) => {
    try {
      const team = await api.post<{ name: string }>('/teams/join', dto);
      toast.success(`You joined ${team.name}`);
      await changed();
    } catch (err) {
      applyServerErrors(form, err);
    }
  });
  return (
    <Card>
      <CardHeader>
        <CardTitle>Join with a code</CardTitle>
        <CardDescription>Ask your captain for the team&apos;s invite code.</CardDescription>
      </CardHeader>
      <CardContent>
        <form onSubmit={onSubmit} noValidate className="space-y-4" aria-label="Join a team">
          <FormError message={errors.root?.server?.message} />
          <Field label="Invite code" error={errors.inviteCode?.message}>
            {(a) => (
              <Input
                {...a}
                {...form.register('inviteCode')}
                autoComplete="off"
                spellCheck={false}
                className="font-mono uppercase"
              />
            )}
          </Field>
          <Button type="submit" disabled={isSubmitting}>
            Join team
          </Button>
        </form>
      </CardContent>
    </Card>
  );
}

function MyInvites() {
  const qc = useQueryClient();
  const changed = useTeamChanged();
  const invites = useMyInvites(true);
  const act = useMutation({
    mutationFn: ({ id, accept }: { id: string; accept: boolean }) =>
      api.post(`/invites/${id}/${accept ? 'accept' : 'decline'}`),
    onSuccess: async (_r, { accept }) => {
      if (accept) await changed();
      else void qc.invalidateQueries({ queryKey: qk.myInvites });
    },
    onError: (err) => {
      toast.error(errorMessage(err));
      void qc.invalidateQueries({ queryKey: qk.myInvites });
    },
  });
  if (!invites.data?.length) return null;
  return (
    <Card>
      <CardHeader>
        <CardTitle>Invitations</CardTitle>
      </CardHeader>
      <CardContent>
        <ul className="space-y-2">
          {invites.data.map((i) => (
            <li
              key={i.id}
              className="flex flex-wrap items-center gap-2 rounded-md border border-border p-3 text-sm"
            >
              <span className="min-w-0 flex-1">
                <span className="font-medium">{i.team.name}</span>
                <span className="text-muted-fg"> · invited by {i.invitedBy.username}</span>
              </span>
              <Button
                size="sm"
                onClick={() => act.mutate({ id: i.id, accept: true })}
                disabled={act.isPending}
              >
                <Check className="h-4 w-4" aria-hidden /> Accept
              </Button>
              <Button
                size="sm"
                variant="outline"
                onClick={() => act.mutate({ id: i.id, accept: false })}
                disabled={act.isPending}
                aria-label={`Decline invitation from ${i.team.name}`}
              >
                <X className="h-4 w-4" aria-hidden /> Decline
              </Button>
            </li>
          ))}
        </ul>
      </CardContent>
    </Card>
  );
}

export function NoTeam() {
  return (
    <div className="space-y-6">
      <h1 className="text-2xl font-bold">My team</h1>
      <MyInvites />
      <div className="grid gap-6 md:grid-cols-2">
        <CreateTeam />
        <JoinTeam />
      </div>
    </div>
  );
}
