import { type AdminUserView, type Role, ROLES } from '@flaghub/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Ban, KeyRound, ShieldCheck, Trash2, Undo2 } from 'lucide-react';
import { useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { toast } from 'sonner';
import { BanDialog, CreateUserDialog } from '@/components/admin/UserDialogs';
import { Pager } from '@/components/Pager';
import { SearchBox } from '@/components/SearchBox';
import { ConfirmDialog } from '@/components/ui/alert-dialog';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { Select } from '@/components/ui/select';
import { PageSpinner } from '@/components/ui/spinner';
import { ADMIN_PAGE_SIZE, useAdminUsers } from '@/lib/admin-queries';
import { api, errorMessage } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { useUrlPage } from '@/lib/paging';

type Pending = { kind: 'ban' | 'delete' | 'reset2fa'; user: AdminUserView } | null;

/** `/admin/users`: search, filter, change roles, ban, reset 2FA, delete, create. */
export function AdminUsersPage() {
  const qc = useQueryClient();
  const { me } = useAuth();
  const [params, setParams] = useSearchParams();
  const [page, setPage] = useUrlPage();
  const role = (ROLES as readonly string[]).includes(params.get('role') ?? '')
    ? (params.get('role') as Role)
    : undefined;
  const bannedParam = params.get('banned');
  const banned = bannedParam === '1' ? true : bannedParam === '0' ? false : undefined;
  const users = useAdminUsers({ page, q: params.get('q') ?? '', role, banned });
  const [pending, setPending] = useState<Pending>(null);
  const refresh = () => qc.invalidateQueries({ queryKey: ['admin'] });

  const setFilter = (key: string, value: string) =>
    setParams((prev) => {
      const next = new URLSearchParams(prev);
      if (value) next.set(key, value);
      else next.delete(key);
      next.delete('page');
      return next;
    });

  const patch = useMutation({
    mutationFn: ({ id, body }: { id: string; body: Record<string, unknown> }) =>
      api.patch(`/admin/users/${id}`, body),
    onSuccess: refresh,
    onError: (err) => toast.error(errorMessage(err)),
  });
  const run = useMutation({
    mutationFn: async (p: NonNullable<Pending>) => {
      if (p.kind === 'delete') await api.delete(`/admin/users/${p.user.id}`);
      else await api.post(`/admin/users/${p.user.id}/2fa/reset`);
      return p;
    },
    onSuccess: (p) => {
      toast.success(
        p.kind === 'delete' ? `${p.user.username} was deleted` : `2FA reset for ${p.user.username}`,
      );
      void refresh();
    },
    onError: (err) => toast.error(errorMessage(err)),
  });

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl font-bold">Users</h1>
        <CreateUserDialog
          onCreate={async (dto) => {
            await api.post('/admin/users', dto);
            toast.success(`${dto.username} created`);
            void refresh();
          }}
        />
      </div>
      <div className="flex flex-wrap items-end gap-4">
        <SearchBox label="Search users" placeholder="Username or email" />
        <div className="grid gap-1">
          <Label htmlFor="role-filter">Role</Label>
          <Select
            id="role-filter"
            value={role ?? ''}
            onChange={(e) => setFilter('role', e.target.value)}
          >
            <option value="">Any</option>
            {ROLES.map((r) => (
              <option key={r} value={r}>
                {r[0] + r.slice(1).toLowerCase()}
              </option>
            ))}
          </Select>
        </div>
        <div className="grid gap-1">
          <Label htmlFor="banned-filter">Status</Label>
          <Select
            id="banned-filter"
            value={bannedParam ?? ''}
            onChange={(e) => setFilter('banned', e.target.value)}
          >
            <option value="">Any</option>
            <option value="0">Active</option>
            <option value="1">Banned</option>
          </Select>
        </div>
      </div>
      {users.isPending ? (
        <PageSpinner />
      ) : users.isError ? (
        <p role="alert" className="text-danger">
          {errorMessage(users.error)}
        </p>
      ) : users.data.items.length === 0 ? (
        <p className="py-8 text-center text-muted-fg">No users match.</p>
      ) : (
        <>
          <ul className="divide-y divide-border rounded-lg border border-border" aria-label="Users">
            {users.data.items.map((u) => {
              const self = u.id === me?.user.id;
              return (
                <li key={u.id} className="flex flex-wrap items-center gap-3 p-3 text-sm">
                  <div className="min-w-[12rem] flex-1">
                    <p className="flex flex-wrap items-center gap-2">
                      <Link to={`/users/${u.username}`} className="font-medium hover:text-primary">
                        {u.username}
                      </Link>
                      {u.totpEnabled && (
                        <Badge variant="outline">
                          <ShieldCheck className="h-3 w-3" aria-hidden /> 2FA
                        </Badge>
                      )}
                      {u.banned && <Badge variant="danger">Banned</Badge>}
                      {self && <Badge variant="primary">You</Badge>}
                    </p>
                    <p className="text-xs text-muted-fg">
                      {u.email}
                      {u.team ? ` · ${u.team.name}` : ''} · Lvl {u.level} · joined{' '}
                      {new Date(u.createdAt).toLocaleDateString()}
                    </p>
                    {u.banned?.reason && (
                      <p className="text-xs text-danger">Reason: {u.banned.reason}</p>
                    )}
                  </div>
                  <Select
                    aria-label={`Role of ${u.username}`}
                    value={u.role}
                    disabled={self || patch.isPending}
                    onChange={(e) => patch.mutate({ id: u.id, body: { role: e.target.value } })}
                    className="h-9"
                  >
                    {ROLES.map((r) => (
                      <option key={r} value={r}>
                        {r[0] + r.slice(1).toLowerCase()}
                      </option>
                    ))}
                  </Select>
                  {u.banned ? (
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => patch.mutate({ id: u.id, body: { banned: null } })}
                      aria-label={`Unban ${u.username}`}
                    >
                      <Undo2 className="h-4 w-4" aria-hidden /> Unban
                    </Button>
                  ) : (
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={self}
                      onClick={() => setPending({ kind: 'ban', user: u })}
                      aria-label={`Ban ${u.username}`}
                    >
                      <Ban className="h-4 w-4" aria-hidden /> Ban
                    </Button>
                  )}
                  {u.totpEnabled && (
                    <Button
                      size="icon"
                      variant="ghost"
                      onClick={() => setPending({ kind: 'reset2fa', user: u })}
                      aria-label={`Reset 2FA of ${u.username}`}
                    >
                      <KeyRound className="h-4 w-4" aria-hidden />
                    </Button>
                  )}
                  <Button
                    size="icon"
                    variant="ghost"
                    disabled={self}
                    onClick={() => setPending({ kind: 'delete', user: u })}
                    aria-label={`Delete ${u.username}`}
                  >
                    <Trash2 className="h-4 w-4 text-danger" aria-hidden />
                  </Button>
                </li>
              );
            })}
          </ul>
          <Pager page={page} total={users.data.total} pageSize={ADMIN_PAGE_SIZE} onPage={setPage} />
        </>
      )}
      {pending?.kind === 'ban' && (
        <BanDialog
          username={pending.user.username}
          onClose={() => setPending(null)}
          onBan={async (reason) => {
            await api.patch(`/admin/users/${pending.user.id}`, { banned: { reason } });
            toast.success(`${pending.user.username} was banned`);
            void refresh();
          }}
        />
      )}
      {pending && pending.kind !== 'ban' && (
        <ConfirmDialog
          open
          onOpenChange={(o) => !o && setPending(null)}
          title={
            pending.kind === 'delete'
              ? `Delete ${pending.user.username}?`
              : `Reset 2FA for ${pending.user.username}?`
          }
          description={
            pending.kind === 'delete'
              ? 'Their personal data is erased and the account anonymised. Solves stay with their team.'
              : 'Two-factor authentication is turned off and their sessions end. They can set it up again.'
          }
          confirmLabel={pending.kind === 'delete' ? 'Delete user' : 'Reset 2FA'}
          danger
          onConfirm={() => {
            run.mutate(pending);
            setPending(null);
          }}
        />
      )}
    </div>
  );
}
