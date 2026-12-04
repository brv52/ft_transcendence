import { WifiOff } from 'lucide-react';
import { useSocket } from '@/lib/socket';

/** Shown only after a live connection was lost (not during the first connect). */
export function ReconnectBanner() {
  const { state } = useSocket();
  if (state !== 'reconnecting') return null;
  return (
    <div
      role="status"
      aria-live="polite"
      className="flex items-center justify-center gap-2 bg-warning/15 px-4 py-1.5 text-sm text-warning"
    >
      <WifiOff className="h-4 w-4" aria-hidden />
      Reconnecting… live updates are paused.
    </div>
  );
}
