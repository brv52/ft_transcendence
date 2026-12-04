import { type TeamDetail, TeamInviteCreateDto, TeamUpdateDto } from '@flaghub/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Crown, LogOut, RefreshCw, Trash2, UserMinus } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { toast } from 'sonner';
import { Avatar } from '@/components/Avatar';
import { CopyButton } from '@/components/CopyButton';
import { PresenceDot } from '@/components/PresenceDot';
import { AvatarUpload } from '@/components/upload/AvatarUpload';
import { ConfirmDialog } from '@/components/ui/alert-dialog';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Field, FormError } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { api, errorMessage } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { applyServerErrors, useZodForm } from '@/lib/forms';
import { qk, useInviteCode, useTeamInvites } from '@/lib/queries';
import { useTeamChanged } from '@/lib/teams';

type Pending =
  | { kind: 'kick'; userId: string; username: string }
  | { kind: 'captain'; userId: string; username: string }
  | { kind: 'leave' }
  | { kind: 'delete' }
  | null;

function Members({
  team,
  isCaptain,
  onAction,
}: {
  team: TeamDetail;
  isCaptain: boolean;
  onAction: (p: Pending) => void;
}) {
  const { me } = useAuth();
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">Members ({team.members.length})</CardTitle>
      </CardHeader>
      <CardContent>
        <ul className="space-y-3" aria-label="Members">
          {team.members.map((m) => (
            <li key={m.id} className="flex flex-wrap items-center gap-2">
              <Avatar name={m.username} url={m.avatarUrl} />
              <div className="min-w-0 flex-1">
                <Link to={`/users/${m.username}`} className="font-medium hover:text-primary">
                  {m.username}
                </Link>
                <div>
                  <PresenceDot userId={m.id} />
                </div>
              </div>
              {m.role === 'CAPTAIN' && (
                <Badge variant="primary">
                  <Crown className="h-3 w-3" aria-hidden /> Captain
                </Badge>
              )}
              {isCaptain && m.id !== me?.user.id && (
                <>
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() =>
                      onAction({ kind: 'captain', userId: m.id, username: m.username })
                    }
                    aria-label={`Make ${m.username} captain`}
                  >
                    <Crown className="h-4 w-4" aria-hidden />
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => onAction({ kind: 'kick', userId: m.id, username: m.username })}
                    aria-label={`Remove ${m.username}`}
                  >
                    <UserMinus className="h-4 w-4 text-danger" aria-hidden />
                  </Button>
                </>
              )}
            </li>
          ))}
        </ul>
      </CardContent>
    </Card>
  );
}

function InviteCode({ teamId, isCaptain }: { teamId: string; isCaptain: boolean }) {
  const qc = useQueryClient();
  const code = useInviteCode(teamId);
  const rotate = useMutation({
    mutationFn: () => api.post<{ inviteCode: string }>(`/teams/${teamId}/invite-code/rotate`),
    onSuccess: (r) => {
      qc.setQueryData(qk.inviteCode(teamId), r);
      toast.success('New invite code generated; the old one no longer works.');
    },
    onError: (err) => toast.error(errorMessage(err)),
  });
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">Invite code</CardTitle>
        <CardDescription>Anyone with this code can join while there is room.</CardDescription>
      </CardHeader>
      <CardContent className="flex items-center gap-2">
        <code
          className="min-w-0 flex-1 truncate rounded-md bg-muted px-3 py-2 font-mono tracking-widest"
          aria-label="Invite code"
        >
          {code.data?.inviteCode ?? '············'}
        </code>
        {code.data && <CopyButton text={code.data.inviteCode} label="Copy invite code" />}
        {isCaptain && (
          <Button
            variant="outline"
            size="icon"
            onClick={() => rotate.mutate()}
            disabled={rotate.isPending}
            aria-label="Generate a new code"
          >
            <RefreshCw className="h-4 w-4" aria-hidden />
          </Button>
        )}
      </CardContent>
    </Card>
  );
}

function Invites({ teamId }: { teamId: string }) {
  const qc = useQueryClient();
  const invites = useTeamInvites(teamId, true);
  const form = useZodForm(TeamInviteCreateDto, { defaultValues: { username: '' } });
  const { errors, isSubmitting } = form.formState;
  const onSubmit = form.handleSubmit(async (dto) => {
    try {
      await api.post(`/teams/${teamId}/invites`, dto);
      form.reset();
      toast.success(`Invitation sent to ${dto.username}`);
      void qc.invalidateQueries({ queryKey: qk.teamInvites(teamId) });
    } catch (err) {
      applyServerErrors(form, err);
    }
  });
  const revoke = useMutation({
    mutationFn: (id: string) => api.delete(`/teams/${teamId}/invites/${id}`),
    onSettled: () => qc.invalidateQueries({ queryKey: qk.teamInvites(teamId) }),
    onError: (err) => toast.error(errorMessage(err)),
  });
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">Invitations</CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        <form onSubmit={onSubmit} noValidate className="space-y-2" aria-label="Invite a player">
          <FormError message={errors.root?.server?.message} />
          <Field label="Username" error={errors.username?.message}>
            {(a) => (
              <div className="flex gap-2">
                <Input {...a} {...form.register('username')} autoComplete="off" />
                <Button type="submit" disabled={isSubmitting}>
                  Invite
                </Button>
              </div>
            )}
          </Field>
        </form>
        {invites.data && invites.data.length > 0 && (
          <ul className="space-y-2" aria-label="Pending invitations">
            {invites.data.map((i) => (
              <li key={i.id} className="flex items-center gap-2 text-sm">
                <span className="flex-1">{i.user.username}</span>
                <span className="text-xs text-muted-fg">
                  expires {new Date(i.expiresAt).toLocaleDateString()}
                </span>
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => revoke.mutate(i.id)}
                  aria-label={`Revoke invitation for ${i.user.username}`}
                >
                  Revoke
                </Button>
              </li>
            ))}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}

function Settings({ team }: { team: TeamDetail }) {
  const changed = useTeamChanged();
  const form = useZodForm(TeamUpdateDto, {
    defaultValues: { name: team.name, description: team.description ?? '' },
  });
  const { errors, isSubmitting, isDirty } = form.formState;
  const onSubmit = form.handleSubmit(async (dto) => {
    try {
      await api.patch(`/teams/${team.id}`, {
        name: dto.name,
        description: dto.description || null,
      });
      toast.success('Team updated');
      form.reset(dto);
      await changed();
    } catch (err) {
      applyServerErrors(form, err);
    }
  });
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">Settings</CardTitle>
      </CardHeader>
      <CardContent className="space-y-6">
        <AvatarUpload
          name={team.name}
          url={team.avatarUrl}
          base={`/teams/${team.id}`}
          kind="TEAM_AVATAR"
          onChange={changed}
        />
        <form onSubmit={onSubmit} noValidate className="space-y-4" aria-label="Team settings">
          <FormError message={errors.root?.server?.message} />
          <Field label="Team name" error={errors.name?.message}>
            {(a) => <Input {...a} {...form.register('name')} />}
          </Field>
          <Field label="Description" error={errors.description?.message}>
            {(a) => <Input {...a} {...form.register('description')} />}
          </Field>
          <Button type="submit" disabled={isSubmitting || !isDirty}>
            Save
          </Button>
        </form>
      </CardContent>
    </Card>
  );
}

export function ManageTeam({ team }: { team: TeamDetail }) {
  const { me } = useAuth();
  const changed = useTeamChanged();
  const [pending, setPending] = useState<Pending>(null);
  const isCaptain = me?.team?.role === 'CAPTAIN';
  const run = useMutation({
    mutationFn: async (p: NonNullable<Pending>) => {
      if (p.kind === 'kick') await api.delete(`/teams/${team.id}/members/${p.userId}`);
      else if (p.kind === 'captain')
        await api.patch(`/teams/${team.id}/members/${p.userId}`, { role: 'CAPTAIN' });
      else if (p.kind === 'leave') await api.delete(`/teams/${team.id}/members/${me!.user.id}`);
      else await api.delete(`/teams/${team.id}`);
      return p;
    },
    onSuccess: async (p) => {
      const msg = {
        kick: `${'username' in p ? p.username : ''} was removed`,
        captain: `${'username' in p ? p.username : ''} is now the captain`,
        leave: 'You left the team',
        delete: 'The team was deleted',
      }[p.kind];
      toast.success(msg);
      await changed();
    },
    onError: (err) => toast.error(errorMessage(err)),
  });

  const confirm =
    pending &&
    {
      kick: {
        title: `Remove ${'username' in pending ? pending.username : ''}?`,
        description: 'They can rejoin only with a new invitation or the code.',
        label: 'Remove',
        danger: true,
      },
      captain: {
        title: `Make ${'username' in pending ? pending.username : ''} captain?`,
        description: 'You become a regular member.',
        label: 'Transfer',
        danger: false,
      },
      leave: {
        title: 'Leave the team?',
        description:
          team.members.length === 1
            ? 'You are the last member: the team is deleted.'
            : isCaptain
              ? 'Captaincy passes to the longest-standing member.'
              : 'Your solves stay with the team.',
        label: 'Leave',
        danger: true,
      },
      delete: {
        title: `Delete ${team.name}?`,
        description:
          'All members are removed and the team disappears from the scoreboard. This cannot be undone.',
        label: 'Delete team',
        danger: true,
      },
    }[pending.kind];

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center gap-4">
        <Avatar name={team.name} url={team.avatarUrl} size="lg" />
        <div className="flex-1">
          <h1 className="text-2xl font-bold">{team.name}</h1>
          <p className="text-sm text-muted-fg">
            {team.rank ? `Rank #${team.rank}` : 'Unranked'} ·{' '}
            <span className="font-mono">{team.score} pts</span> ·{' '}
            <Link to={`/teams/${team.slug}`} className="hover:text-primary">
              public page
            </Link>
          </p>
        </div>
        <Button variant="outline" onClick={() => setPending({ kind: 'leave' })}>
          <LogOut className="h-4 w-4" aria-hidden /> Leave team
        </Button>
      </div>
      <div className="grid gap-6 lg:grid-cols-2">
        <Members team={team} isCaptain={isCaptain} onAction={setPending} />
        <div className="space-y-6">
          <InviteCode teamId={team.id} isCaptain={isCaptain} />
          {isCaptain && <Invites teamId={team.id} />}
        </div>
      </div>
      {isCaptain && (
        <div className="grid gap-6 lg:grid-cols-2">
          <Settings team={team} />
          <Card className="border-danger/40">
            <CardHeader>
              <CardTitle className="text-base text-danger">Danger zone</CardTitle>
              <CardDescription>
                Deleting the team removes every member and its scoreboard entry.
              </CardDescription>
            </CardHeader>
            <CardContent>
              <Button variant="danger" onClick={() => setPending({ kind: 'delete' })}>
                <Trash2 className="h-4 w-4" aria-hidden /> Delete team
              </Button>
            </CardContent>
          </Card>
        </div>
      )}
      {confirm && (
        <ConfirmDialog
          open
          onOpenChange={(o) => !o && setPending(null)}
          title={confirm.title}
          description={confirm.description}
          confirmLabel={confirm.label}
          danger={confirm.danger}
          onConfirm={() => pending && run.mutate(pending)}
        />
      )}
    </div>
  );
}
