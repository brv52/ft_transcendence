import { CategoryUpsertDto } from '@flaghub/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Pencil, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Field, FormError } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { api, errorMessage } from '@/lib/api';
import { applyServerErrors, useZodForm } from '@/lib/forms';
import { type CategoryView, qk, useCategories } from '@/lib/queries';

function CategoryForm({ category, onDone }: { category?: CategoryView; onDone: () => void }) {
  const qc = useQueryClient();
  const form = useZodForm(CategoryUpsertDto, {
    defaultValues: {
      slug: category?.slug ?? '',
      name: category?.name ?? '',
      color: category?.color ?? '#64748b',
      order: category?.order ?? 0,
    },
  });
  const { errors, isSubmitting } = form.formState;
  const submit = form.handleSubmit(async (dto) => {
    try {
      if (category) await api.patch(`/admin/categories/${category.id}`, dto);
      else await api.post('/admin/categories', dto);
      toast.success(category ? 'Category updated' : 'Category created');
      void qc.invalidateQueries({ queryKey: qk.categories });
      form.reset();
      onDone();
    } catch (err) {
      applyServerErrors(form, err);
    }
  });
  return (
    <form
      onSubmit={submit}
      noValidate
      className="flex flex-wrap items-end gap-3"
      aria-label={category ? `Edit ${category.name}` : 'New category'}
    >
      <div className="w-full">
        <FormError message={errors.root?.server?.message} />
      </div>
      <Field label="Name" error={errors.name?.message}>
        {(a) => <Input {...a} className="w-40" {...form.register('name')} />}
      </Field>
      <Field label="Slug" error={errors.slug?.message}>
        {(a) => <Input {...a} className="w-32 font-mono" {...form.register('slug')} />}
      </Field>
      <Field label="Colour" error={errors.color?.message}>
        {(a) => <Input {...a} type="color" className="w-16 p-1" {...form.register('color')} />}
      </Field>
      <Field label="Order" error={errors.order?.message}>
        {(a) => (
          <Input
            {...a}
            type="number"
            className="w-20"
            {...form.register('order', { valueAsNumber: true })}
          />
        )}
      </Field>
      <Button type="submit" disabled={isSubmitting}>
        {category ? 'Save' : 'Add'}
      </Button>
      {category && (
        <Button type="button" variant="ghost" onClick={onDone}>
          Cancel
        </Button>
      )}
    </form>
  );
}

export function CategoriesCard() {
  const qc = useQueryClient();
  const list = useCategories();
  const [editing, setEditing] = useState<string | null>(null);
  const remove = useMutation({
    mutationFn: (id: string) => api.delete(`/admin/categories/${id}`),
    onSuccess: () => qc.invalidateQueries({ queryKey: qk.categories }),
    onError: (err) => toast.error(errorMessage(err)),
  });
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">Categories</CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        <ul className="divide-y divide-border" aria-label="Categories">
          {list.data?.map((c) =>
            editing === c.id ? (
              <li key={c.id} className="py-2">
                <CategoryForm category={c} onDone={() => setEditing(null)} />
              </li>
            ) : (
              <li key={c.id} className="flex items-center gap-3 py-2 text-sm">
                <span
                  className="h-3 w-3 rounded-full"
                  style={{ backgroundColor: c.color }}
                  aria-hidden
                />
                <span className="flex-1 font-medium">{c.name}</span>
                <code className="text-xs text-muted-fg">{c.slug}</code>
                <span className="text-xs text-muted-fg">{c.challengeCount} challenges</span>
                <Button
                  size="icon"
                  variant="ghost"
                  onClick={() => setEditing(c.id)}
                  aria-label={`Edit ${c.name}`}
                >
                  <Pencil className="h-4 w-4" aria-hidden />
                </Button>
                <Button
                  size="icon"
                  variant="ghost"
                  onClick={() => remove.mutate(c.id)}
                  aria-label={`Delete ${c.name}`}
                >
                  <Trash2 className="h-4 w-4 text-danger" aria-hidden />
                </Button>
              </li>
            ),
          )}
        </ul>
        <CategoryForm onDone={() => undefined} />
      </CardContent>
    </Card>
  );
}
