import { Droplet } from 'lucide-react';
import { useState } from 'react';
import { useSocketEvent } from '@/lib/socket';

interface Blood {
  key: string;
  team: string;
  user: string;
  challenge: string;
  at: string;
}

const KEEP = 5;

/** Live feed of first bloods (`solve:new` with firstBlood), newest first. */
export function FirstBloodTicker() {
  const [items, setItems] = useState<Blood[]>([]);
  useSocketEvent('solve:new', (p) => {
    if (!p.firstBlood) return;
    setItems((prev) =>
      [
        {
          key: `${p.challengeId}-${p.at}`,
          team: p.teamName,
          user: p.username,
          challenge: p.challengeTitle,
          at: p.at,
        },
        ...prev,
      ].slice(0, KEEP),
    );
  });
  return (
    <section aria-labelledby="fb-heading" className="rounded-lg border border-border bg-card p-4">
      <h2 id="fb-heading" className="mb-2 flex items-center gap-2 text-sm font-semibold">
        <Droplet className="h-4 w-4 text-danger" aria-hidden /> First bloods
      </h2>
      <ul aria-live="polite" className="space-y-1 text-sm">
        {items.length === 0 ? (
          <li className="text-muted-fg">First bloods appear here live.</li>
        ) : (
          items.map((b) => (
            <li key={b.key}>
              <span className="font-medium">{b.team}</span> ({b.user}) drew first blood on{' '}
              <span className="font-medium">{b.challenge}</span>{' '}
              <time dateTime={b.at} className="text-xs text-muted-fg">
                {new Date(b.at).toLocaleTimeString()}
              </time>
            </li>
          ))
        )}
      </ul>
    </section>
  );
}
