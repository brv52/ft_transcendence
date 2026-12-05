import type { DeploySummary } from '@flaghub/shared';
import { Globe, Lock, Server } from 'lucide-react';

/**
 * A small topology for a lab (§D2.3): which hosts your attackbox can reach directly (the exposed
 * entry on the `dmz`) versus the internal hosts you can only pivot to. Driven by the per-host
 * `exposed` flag, so it always matches what the orchestrator actually publishes.
 */
export function LabTopology({ deploy }: { deploy: DeploySummary }) {
  if (deploy.kind !== 'LAB' || deploy.hosts.length === 0) return null;
  const reachable = deploy.hosts.filter((h) => h.exposed);
  const internal = deploy.hosts.filter((h) => !h.exposed);

  return (
    <figure
      className="space-y-2 rounded-md border border-border p-3"
      aria-label="Lab topology"
      role="group"
    >
      <figcaption className="flex items-center gap-2 text-sm font-semibold">
        <Server className="h-4 w-4" aria-hidden /> Topology
      </figcaption>
      <div className="grid gap-3 sm:grid-cols-2">
        <Tier
          icon={<Globe className="h-3.5 w-3.5" aria-hidden />}
          title="Reachable from your attackbox"
          hint="Exposed on the dmz network."
          hosts={reachable}
          tone="primary"
        />
        <Tier
          icon={<Lock className="h-3.5 w-3.5" aria-hidden />}
          title="Internal"
          hint="No direct route — pivot through a foothold."
          hosts={internal}
          tone="muted"
        />
      </div>
    </figure>
  );
}

function Tier({
  icon,
  title,
  hint,
  hosts,
  tone,
}: {
  icon: React.ReactNode;
  title: string;
  hint: string;
  hosts: DeploySummary['hosts'];
  tone: 'primary' | 'muted';
}) {
  return (
    <div className="space-y-2" role="group" aria-label={title}>
      <p
        className={`flex items-center gap-1.5 text-xs font-medium ${
          tone === 'primary' ? 'text-primary' : 'text-muted-fg'
        }`}
      >
        {icon} {title}
      </p>
      {hosts.length > 0 ? (
        <ul className="flex flex-wrap gap-1.5">
          {hosts.map((h) => (
            <li
              key={h.name}
              className={`rounded border px-2 py-1 font-mono text-xs ${
                tone === 'primary'
                  ? 'border-primary/40 bg-primary/10'
                  : 'border-border bg-surface text-muted-fg'
              }`}
            >
              {h.name}
              {h.entry && <span className="ml-1 not-italic text-muted-fg">(entry)</span>}
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-xs text-muted-fg">None.</p>
      )}
      <p className="text-xs text-muted-fg">{hint}</p>
    </div>
  );
}
