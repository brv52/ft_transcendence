import { AnnouncementCreateDto } from '@flaghub/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Field, FormError } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { api, errorMessage } from '@/lib/api';
import { applyServerErrors, useZodForm } from '@/lib/forms';
import { qk, useAnnouncements } from '@/lib/queries';

/** `/admin/announcements`: broadcast to every connected client and list recent ones. */
export function AdminAnnouncementsPage() {
  const qc = useQueryClient();
  const list = useAnnouncements();
  const form = useZodForm(AnnouncementCreateDto, { defaultValues: { title: '', body: '' } });
  const { errors, isSubmitting } = form.formState;
  const refresh = () => qc.invalidateQueries({ queryKey: qk.announcements });
  const submit = form.handleSubmit(async (dto) => {
    try {
      await api.post('/admin/announcements', dto);
      form.reset();
      toast.success('Announcement sent');
      void refresh();
    } catch (err) {
      applyServerErrors(form, err);
    }
  });
  const remove = useMutation({
    mutationFn: (id: string) => api.delete(`/admin/announcements/${id}`),
    onSuccess: refresh,
    onError: (err) => toast.error(errorMessage(err)),
  });
  return (
    <div className="space-y-6">
      <h1 className="text-2xl font-bold">Announcements</h1>
      <Card>
        <CardHeader>
          <CardTitle className="text-base">New announcement</CardTitle>
          <CardDescription>
            Shown live to everyone connected, on the home page and in notifications.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <form onSubmit={submit} noValidate className="space-y-4" aria-label="New announcement">
            <FormError message={errors.root?.server?.message} />
            <Field label="Title" error={errors.title?.message}>
              {(a) => <Input {...a} {...form.register('title')} />}
            </Field>
            <Field label="Message" error={errors.body?.message}>
              {(a) => <Textarea {...a} rows={4} {...form.register('body')} />}
            </Field>
            <Button type="submit" disabled={isSubmitting}>
              Send to everyone
            </Button>
          </form>
        </CardContent>
      </Card>
      {list.data && list.data.length > 0 && (
        <ul className="space-y-2" aria-label="Announcements">
          {list.data.map((a) => (
            <li key={a.id} className="flex items-start gap-3 rounded-lg border border-border p-3">
              <div className="min-w-0 flex-1">
                <p className="font-medium">{a.title}</p>
                <p className="whitespace-pre-line text-sm text-muted-fg">{a.body}</p>
                <time dateTime={a.createdAt} className="text-xs text-muted-fg">
                  {new Date(a.createdAt).toLocaleString()}
                </time>
              </div>
              <Button
                size="icon"
                variant="ghost"
                onClick={() => remove.mutate(a.id)}
                aria-label={`Delete “${a.title}”`}
              >
                <Trash2 className="h-4 w-4 text-danger" aria-hidden />
              </Button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
