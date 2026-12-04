import type { SessionView } from '@flaghub/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Monitor } from 'lucide-react';
import { toast } from 'sonner';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Spinner } from '@/components/ui/spinner';
import { api, errorMessage } from '@/lib/api';
import { deviceLabel } from '@/lib/device';
import { qk, useSessions } from '@/lib/queries';

export function SessionsCard() {
  const qc = useQueryClient();
  const sessions = useSessions();
  const revoke = useMutation({
    mutationFn: (s: SessionView) => api.delete(`/auth/sessions/${s.id}`),
    onSuccess: () => toast.success('Session signed out'),
    onError: (err) => toast.error(errorMessage(err)),
    onSettled: () => qc.invalidateQueries({ queryKey: qk.sessions }),
  });
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">Active sessions</CardTitle>
        <CardDescription>Devices currently signed in to your account.</CardDescription>
      </CardHeader>
      <CardContent>
        {sessions.isPending ? (
          <Spinner />
        ) : sessions.isError ? (
          <p role="alert" className="text-sm text-danger">
            {errorMessage(sessions.error)}
          </p>
        ) : (
          <ul className="divide-y divide-border" aria-label="Sessions">
            {sessions.data.map((s) => {
              const label = deviceLabel(s.userAgent);
              return (
                <li key={s.id} className="flex flex-wrap items-center gap-3 py-2 text-sm">
                  <Monitor className="h-4 w-4 text-muted-fg" aria-hidden />
                  <div className="min-w-0 flex-1">
                    <p className="font-medium">
                      {label} {s.current && <Badge variant="primary">This device</Badge>}
                    </p>
                    <p className="text-xs text-muted-fg">
                      {s.ip ?? 'unknown IP'} · since {new Date(s.createdAt).toLocaleString()}
                    </p>
                  </div>
                  {!s.current && (
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => revoke.mutate(s)}
                      disabled={revoke.isPending}
                      aria-label={`Sign out ${label}`}
                    >
                      Sign out
                    </Button>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}
