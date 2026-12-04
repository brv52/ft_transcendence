import { Link } from 'react-router-dom';
import { Button } from '@/components/ui/button';

export function NotFoundPage() {
  return (
    <section className="mx-auto flex max-w-md flex-col items-center gap-4 py-16 text-center">
      <p className="font-mono text-6xl font-bold text-primary">404</p>
      <h1 className="text-xl font-semibold">Page not found</h1>
      <p className="text-muted-fg">This flag does not exist. Maybe it was never planted.</p>
      <Button asChild>
        <Link to="/">Back home</Link>
      </Button>
    </section>
  );
}
