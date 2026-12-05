import {
  type AuthorChallengeView,
  type DeploySpec,
  DeploySpec as DeploySpecSchema,
  type NormalizedDeploy,
} from '@flaghub/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Server } from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { FormError } from '@/components/ui/field';
import { Textarea } from '@/components/ui/textarea';
import { api, ApiError, errorMessage } from '@/lib/api';
import { qk } from '@/lib/queries';

/** Rebuild the author-facing `deploy` block from the normalized form stored on the challenge. */
function toSpec(d: NormalizedDeploy): DeploySpec {
  if (d.kind === 'none') return { kind: 'none' };
  const hosts = d.hosts.map((h) => ({
    name: h.name,
    image: h.image.replace(/:latest$/, ''),
    ...(d.kind === 'lab' ? { networks: h.networks } : {}),
    ...(h.entry ? { entry: true } : {}),
    ...(h.security !== d.security ? { security: h.security } : {}),
    ...(h.expose.length
      ? {
          expose: h.expose.map((e) => ({
            port: e.port,
            protocol: e.protocol,
            ...(e.label ? { label: e.label } : {}),
            ...(e.user ? { user: e.user } : {}),
          })),
        }
      : {}),
  }));
  return {
    kind: d.kind,
    security: d.security,
    attackbox: d.attackbox,
    ...(d.ttl ? { ttl: d.ttl } : {}),
    ...(d.kind === 'lab' ? { networks: d.networks.map((name) => ({ name })) } : {}),
    hosts,
  };
}

/**
 * Deployment editor (§B3): challenges are authored as `challenge.yml`, so the GUI edits the same
 * `deploy` block as validated JSON (the shared DeploySpec schema runs client-side before PUT). A
 * read-only summary above shows the normalized result the orchestrator will run.
 */
export function DeployEditor({
  challenge,
  disabled,
}: {
  challenge: AuthorChallengeView;
  disabled?: boolean;
}) {
  const qc = useQueryClient();
  const d = challenge.deploy;
  const [text, setText] = useState(() => JSON.stringify(toSpec(d), null, 2));
  const [error, setError] = useState<string | null>(null);

  const save = useMutation({
    mutationFn: (spec: DeploySpec) =>
      api.put<AuthorChallengeView>(`/author/challenges/${challenge.id}/deploy`, spec),
    onSuccess: (next) => {
      qc.setQueryData(qk.authorChallenge(challenge.id), next);
      setText(JSON.stringify(toSpec(next.deploy), null, 2));
      setError(null);
      toast.success('Deployment saved');
    },
    onError: (err) => {
      if (err instanceof ApiError && err.fieldIssues.length) {
        setError(err.fieldIssues.map((i) => `${i.path.join('.')}: ${i.message}`).join('\n'));
      } else {
        setError(errorMessage(err));
      }
    },
  });

  const onSave = () => {
    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch {
      setError('Not valid JSON');
      return;
    }
    const r = DeploySpecSchema.safeParse(parsed);
    if (!r.success) {
      setError(
        r.error.issues.map((i) => `${i.path.join('.') || '(root)'}: ${i.message}`).join('\n'),
      );
      return;
    }
    setError(null);
    save.mutate(parsed as DeploySpec);
  };

  return (
    <Card role="region" aria-label="Deployment">
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-base">
          <Server className="h-4 w-4" aria-hidden /> Deployment
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-3">
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <Badge variant="outline">{d.kind}</Badge>
          <Badge variant={d.security === 'machine' ? 'warning' : 'outline'}>{d.security}</Badge>
          {d.attackbox && <Badge variant="primary">attackbox</Badge>}
          {d.ttl && <span className="text-xs text-muted-fg">ttl {d.ttl}s</span>}
        </div>
        {d.kind !== 'none' && (
          <ul className="space-y-1 text-sm">
            {d.hosts.map((h) => (
              <li key={h.name} className="flex flex-wrap items-center gap-2">
                <span className="font-mono font-medium">{h.name}</span>
                {h.entry && <span className="text-xs text-primary">entry</span>}
                {d.kind === 'lab' && (
                  <span className="text-xs text-muted-fg">[{h.networks.join(', ')}]</span>
                )}
                {h.expose.map((e) => (
                  <span key={e.port} className="text-xs text-muted-fg">
                    {e.protocol}:{e.port}
                  </span>
                ))}
              </li>
            ))}
          </ul>
        )}

        {!disabled && (
          <>
            <label className="text-sm font-medium" htmlFor="deploy-spec">
              deploy (JSON)
            </label>
            <Textarea
              id="deploy-spec"
              value={text}
              onChange={(e) => setText(e.target.value)}
              rows={14}
              spellCheck={false}
              className="font-mono text-xs"
            />
            {error && <FormError message={error} />}
            <Button onClick={onSave} disabled={save.isPending}>
              Save deployment
            </Button>
          </>
        )}
      </CardContent>
    </Card>
  );
}
