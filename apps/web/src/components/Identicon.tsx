import { identicon } from '@/lib/identicon';

export function Identicon({ name, className }: { name: string; className?: string }) {
  const { hue, cells } = identicon(name);
  return (
    <svg viewBox="-1 -1 7 7" className={className} aria-hidden data-testid="identicon">
      <rect
        x="-1"
        y="-1"
        width="7"
        height="7"
        fill={`hsl(${hue} 45% 92%)`}
        className="dark:opacity-20"
      />
      {cells.map((on, i) =>
        on ? (
          <rect
            key={i}
            x={i % 5}
            y={Math.floor(i / 5)}
            width="1.02"
            height="1.02"
            fill={`hsl(${hue} 55% 45%)`}
          />
        ) : null,
      )}
    </svg>
  );
}
