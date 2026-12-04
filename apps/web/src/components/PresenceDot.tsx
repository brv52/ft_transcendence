import { usePresence } from '@/lib/socket';
import { cn } from '@/lib/utils';

export function PresenceDot({ userId }: { userId: string }) {
  const online = usePresence(userId);
  const label = online ? 'Online' : 'Offline';
  return (
    <span className="inline-flex items-center gap-1.5 text-xs text-muted-fg">
      <span
        className={cn('h-2 w-2 rounded-full', online ? 'bg-primary' : 'bg-muted-fg/40')}
        aria-hidden
      />
      {label}
    </span>
  );
}
