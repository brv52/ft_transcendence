import type { NotificationList } from '@flaghub/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { CheckCheck } from 'lucide-react';
import { Link, useSearchParams } from 'react-router-dom';
import { toast } from 'sonner';
import { describeNotification } from '@/components/notifications/describe';
import { Pager } from '@/components/Pager';
import { Button } from '@/components/ui/button';
import { PageSpinner } from '@/components/ui/spinner';
import { api, errorMessage } from '@/lib/api';
import { useUrlPage } from '@/lib/paging';
import { NOTIFICATIONS_PAGE_SIZE, useAnnouncements, useNotifications } from '@/lib/queries';
import { cn } from '@/lib/utils';

/** `/notifications`: inbox with mark read / mark all read, plus recent announcements. */
export function NotificationsPage() {
  const qc = useQueryClient();
  const [params, setParams] = useSearchParams();
  const unreadOnly = params.get('filter') === 'unread';
  const [page, setPage] = useUrlPage();
  const list = useNotifications(page, unreadOnly);
  const announcements = useAnnouncements();
  const refresh = () => qc.invalidateQueries({ queryKey: ['notifications'] });
  const readOne = useMutation({
    mutationFn: (id: string) => api.post(`/notifications/${id}/read`),
    onSuccess: refresh,
    onError: (err) => toast.error(errorMessage(err)),
  });
  const readAll = useMutation({
    mutationFn: () => api.post<{ updated: number }>('/notifications/read-all'),
    onSuccess: refresh,
    onError: (err) => toast.error(errorMessage(err)),
  });
  const data: NotificationList | undefined = list.data;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl font-bold">Notifications</h1>
        <div className="flex flex-wrap gap-2">
          <Button
            variant={unreadOnly ? 'outline' : 'default'}
            size="sm"
            onClick={() => setParams({}, { replace: true })}
            aria-pressed={!unreadOnly}
          >
            All
          </Button>
          <Button
            variant={unreadOnly ? 'default' : 'outline'}
            size="sm"
            onClick={() => setParams({ filter: 'unread' }, { replace: true })}
            aria-pressed={unreadOnly}
          >
            Unread{data ? ` (${data.unread})` : ''}
          </Button>
          <Button
            size="sm"
            variant="ghost"
            onClick={() => readAll.mutate()}
            disabled={!data?.unread || readAll.isPending}
          >
            <CheckCheck className="h-4 w-4" aria-hidden /> Mark all read
          </Button>
        </div>
      </div>
      {list.isPending ? (
        <PageSpinner />
      ) : list.isError ? (
        <p role="alert" className="text-danger">
          {errorMessage(list.error)}
        </p>
      ) : list.data.items.length === 0 ? (
        <p className="py-8 text-center text-muted-fg">
          {unreadOnly ? 'Nothing unread.' : 'No notifications yet.'}
        </p>
      ) : (
        <>
          <ul
            className="divide-y divide-border rounded-lg border border-border"
            aria-label="Notifications"
          >
            {list.data.items.map((n) => {
              const d = describeNotification(n);
              const unread = !n.readAt;
              return (
                <li
                  key={n.id}
                  className={cn(
                    'flex flex-wrap items-center gap-3 p-3 text-sm',
                    unread && 'bg-primary/5',
                  )}
                >
                  <span
                    className={cn(
                      'h-2 w-2 shrink-0 rounded-full',
                      unread ? 'bg-primary' : 'bg-transparent',
                    )}
                    aria-hidden
                  />
                  <div className="min-w-0 flex-1">
                    {d.to ? (
                      <Link to={d.to} className={cn('hover:text-primary', unread && 'font-medium')}>
                        {d.text}
                      </Link>
                    ) : (
                      <span className={cn(unread && 'font-medium')}>{d.text}</span>
                    )}
                    {unread && <span className="sr-only"> (unread)</span>}
                  </div>
                  <time dateTime={n.createdAt} className="text-xs text-muted-fg">
                    {new Date(n.createdAt).toLocaleString()}
                  </time>
                  {unread && (
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() => readOne.mutate(n.id)}
                      aria-label={`Mark “${d.text}” as read`}
                    >
                      Mark read
                    </Button>
                  )}
                </li>
              );
            })}
          </ul>
          <Pager
            page={page}
            total={list.data.total}
            pageSize={NOTIFICATIONS_PAGE_SIZE}
            onPage={setPage}
          />
        </>
      )}
      {announcements.data && announcements.data.length > 0 && (
        <section aria-labelledby="ann-heading" className="space-y-2">
          <h2 id="ann-heading" className="text-lg font-semibold">
            Announcements
          </h2>
          <ul className="space-y-2">
            {announcements.data.map((a) => (
              <li key={a.id} className="rounded-lg border border-border p-3">
                <p className="font-medium">{a.title}</p>
                <p className="whitespace-pre-line text-sm text-muted-fg">{a.body}</p>
                <time dateTime={a.createdAt} className="text-xs text-muted-fg">
                  {new Date(a.createdAt).toLocaleString()}
                </time>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
