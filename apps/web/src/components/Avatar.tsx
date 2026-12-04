import { cn } from '@/lib/utils';
import { Identicon } from './Identicon';

/** Uploaded avatar or a deterministic identicon; decorative (the name is always rendered next to it). */
export function Avatar({
  name,
  url,
  size = 'md',
  className,
}: {
  name: string;
  url: string | null | undefined;
  size?: 'sm' | 'md' | 'lg' | 'xl';
  className?: string;
}) {
  const box = {
    sm: 'h-6 w-6',
    md: 'h-8 w-8',
    lg: 'h-12 w-12',
    xl: 'h-24 w-24',
  }[size];
  return (
    <span
      className={cn(
        'inline-flex shrink-0 items-center justify-center overflow-hidden rounded-full bg-muted',
        box,
        className,
      )}
      aria-hidden
    >
      {url ? (
        <img src={url} alt="" className="h-full w-full object-cover" />
      ) : (
        <Identicon name={name} className="h-full w-full" />
      )}
    </span>
  );
}
