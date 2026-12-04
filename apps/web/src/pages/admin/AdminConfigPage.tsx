import { CategoriesCard } from '@/components/admin/CategoriesCard';
import { CtfConfigForm } from '@/components/admin/CtfConfigForm';
import { PageSpinner } from '@/components/ui/spinner';
import { useAdminConfig } from '@/lib/admin-queries';
import { errorMessage } from '@/lib/api';

/** `/admin/config`: event timing, registration, team size and categories. */
export function AdminConfigPage() {
  const q = useAdminConfig();
  return (
    <div className="space-y-6">
      <h1 className="text-2xl font-bold">Configuration</h1>
      {q.isPending ? (
        <PageSpinner />
      ) : q.isError ? (
        <p role="alert" className="text-danger">
          {errorMessage(q.error)}
        </p>
      ) : (
        <CtfConfigForm config={q.data} />
      )}
      <CategoriesCard />
    </div>
  );
}
