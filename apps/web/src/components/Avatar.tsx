import { cn } from '@/lib/utils';

/** Uploaded avatar or the first letter; decorative (the name is always rendered next to it). */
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
    sm: 'h-6 w-6 text-xs',
    md: 'h-8 w-8 text-sm',
    lg: 'h-12 w-12 text-lg',
    xl: 'h-24 w-24 text-3xl',
  }[size];
  return (
    <span
      className={cn(
        'inline-flex shrink-0 items-center justify-center overflow-hidden rounded-full bg-muted font-semibold uppercase',
        box,
        className,
      )}
      aria-hidden
    >
      {url ? <img src={url} alt="" className="h-full w-full object-cover" /> : name.slice(0, 1)}
    </span>
  );
}
