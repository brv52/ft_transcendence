import {
  type AuthorFlagView,
  ChallengeFlagCreateDto,
  ChallengeFlagPatchDto,
  defaultEnvVar,
  type FlagType,
} from '@flaghub/shared';
import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Pencil, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { type Resolver, useForm } from 'react-hook-form';
import { toast } from 'sonner';
import { z } from 'zod';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Field, FormError } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { Select } from '@/components/ui/select';
import { api, errorMessage } from '@/lib/api';
import { applyServerErrors } from '@/lib/forms';
import { qk } from '@/lib/queries';

interface FlagFormValues {
  name: string;
  label: string;
  type: FlagType;
  value: string;
  regex: string;
  envVar: string;
  scoringType: 'DYNAMIC' | 'STATIC';
  initialValue: number;
  minimumValue: number;
  decay: number;
}

function toDto(v: FlagFormValues): Record<string, unknown> {
  const out: Record<string, unknown> = {
    name: v.name,
    type: v.type,
    scoringType: v.scoringType,
    initialValue: v.initialValue,
    minimumValue: v.minimumValue,
    decay: v.decay,
  };
  if (v.label.trim()) out.label = v.label.trim();
  if (v.type === 'STATIC' && v.value) out.value = v.value;
  if (v.type === 'REGEX' && v.regex) out.regex = v.regex;
  if (v.type === 'DYNAMIC') out.envVar = v.envVar || defaultEnvVar(v.name);
  return out;
}

function FlagForm({
  flag,
  label,
  onSubmit,
  onCancel,
}: {
  flag?: AuthorFlagView;
  label: string;
  onSubmit: (dto: Record<string, unknown>) => Promise<unknown>;
  onCancel?: () => void;
}) {
  const schema = flag ? ChallengeFlagPatchDto : ChallengeFlagCreateDto;
  // Validate the cleaned payload (toDto) against the shared schema, exactly like the API does.
  const resolver = zodResolver(
    z.preprocess((v) => toDto(v as FlagFormValues), schema),
  ) as unknown as Resolver<FlagFormValues>;
  const form = useForm<FlagFormValues>({
    mode: 'onTouched',
    resolver,
    defaultValues: {
      name: flag?.name ?? '',
      label: flag?.label ?? '',
      type: flag?.type ?? 'DYNAMIC',
      value: '',
      regex: flag?.regex ?? '',
      envVar: flag?.envVar ?? '',
      scoringType: flag?.scoringType ?? 'DYNAMIC',
      initialValue: flag?.initialValue ?? 500,
      minimumValue: flag?.minimumValue ?? 100,
      decay: flag?.decay ?? 20,
    },
  });
  const { errors, isSubmitting } = form.formState;
  const type = form.watch('type') as FlagType;
  const scoring = form.watch('scoringType');
  const submit = form.handleSubmit(async (dto) => {
    try {
      // `dto` is the schema's validated output (toDto already applied by the resolver).
      await onSubmit(dto as unknown as Record<string, unknown>);
      if (!flag) form.reset();
    } catch (err) {
      applyServerErrors(form, err);
    }
  });
  return (
    <form onSubmit={submit} noValidate className="space-y-3" aria-label={label}>
      <FormError message={errors.root?.server?.message} />
      <div className="flex flex-wrap gap-3">
        <Field label="Name" error={errors.name?.message}>
          {(a) => <Input {...a} className="w-40 font-mono" {...form.register('name')} />}
        </Field>
        <Field label="Label" error={errors.label?.message}>
          {(a) => <Input {...a} className="w-40" {...form.register('label')} />}
        </Field>
        <Field label="Type" error={errors.type?.message}>
          {(a) => (
            <Select {...a} className="w-32" {...form.register('type')}>
              <option value="DYNAMIC">Dynamic</option>
              <option value="STATIC">Static</option>
              <option value="REGEX">Regex</option>
            </Select>
          )}
        </Field>
      </div>
      {type === 'STATIC' && (
        <Field
          label={flag ? 'Flag value (leave blank to keep)' : 'Flag value'}
          error={errors.value?.message}
        >
          {(a) => <Input {...a} className="font-mono" {...form.register('value')} />}
        </Field>
      )}
      {type === 'REGEX' && (
        <Field label="Regex" error={errors.regex?.message}>
          {(a) => <Input {...a} className="font-mono" {...form.register('regex')} />}
        </Field>
      )}
      {type === 'DYNAMIC' && (
        <Field label="Env var" error={errors.envVar?.message} hint="FLAG or FLAG_<NAME>">
          {(a) => <Input {...a} className="w-48 font-mono" {...form.register('envVar')} />}
        </Field>
      )}
      <div className="flex flex-wrap items-end gap-3">
        <Field label="Scoring" error={errors.scoringType?.message}>
          {(a) => (
            <Select {...a} className="w-32" {...form.register('scoringType')}>
              <option value="DYNAMIC">Dynamic</option>
              <option value="STATIC">Static</option>
            </Select>
          )}
        </Field>
        <Field label="Initial" error={errors.initialValue?.message}>
          {(a) => (
            <Input
              {...a}
              type="number"
              className="w-24"
              {...form.register('initialValue', { valueAsNumber: true })}
            />
          )}
        </Field>
        {scoring !== 'STATIC' && (
          <>
            <Field label="Minimum" error={errors.minimumValue?.message}>
              {(a) => (
                <Input
                  {...a}
                  type="number"
                  className="w-24"
                  {...form.register('minimumValue', { valueAsNumber: true })}
                />
              )}
            </Field>
            <Field label="Decay" error={errors.decay?.message}>
              {(a) => (
                <Input
                  {...a}
                  type="number"
                  className="w-24"
                  {...form.register('decay', { valueAsNumber: true })}
                />
              )}
            </Field>
          </>
        )}
        <Button type="submit" disabled={isSubmitting}>
          {label}
        </Button>
        {onCancel && (
          <Button type="button" variant="ghost" onClick={onCancel}>
            Cancel
          </Button>
        )}
      </div>
    </form>
  );
}

/**
 * Multi-flag editor (§B flags): a challenge has 1–5 named flags, each with its own type and scoring.
 * STATIC values are write-only (shown as "set"); DYNAMIC flags carry the env var injected into the
 * deployment.
 */
export function FlagsEditor({
  challengeId,
  flags,
  disabled,
}: {
  challengeId: string;
  flags: AuthorFlagView[];
  disabled?: boolean;
}) {
  const qc = useQueryClient();
  const [editing, setEditing] = useState<string | null>(null);
  const refresh = () => qc.invalidateQueries({ queryKey: qk.authorChallenge(challengeId) });
  const remove = useMutation({
    mutationFn: (flagId: string) => api.delete(`/author/challenges/${challengeId}/flags/${flagId}`),
    onSuccess: refresh,
    onError: (err) => toast.error(errorMessage(err)),
  });
  return (
    <Card role="region" aria-label="Flags">
      <CardHeader>
        <CardTitle className="text-base">Flags ({flags.length})</CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        <ul className="space-y-2" aria-label="Flags">
          {flags.map((f) =>
            editing === f.id ? (
              <li key={f.id} className="rounded-md border border-border p-3">
                <FlagForm
                  flag={f}
                  label="Save flag"
                  onSubmit={async (dto) => {
                    await api.patch(`/author/challenges/${challengeId}/flags/${f.id}`, dto);
                    setEditing(null);
                    await refresh();
                  }}
                  onCancel={() => setEditing(null)}
                />
              </li>
            ) : (
              <li
                key={f.id}
                className="flex flex-wrap items-center gap-2 rounded-md border border-border p-3 text-sm"
              >
                <span className="font-mono font-medium">{f.name}</span>
                <span className="text-muted-fg">{f.label}</span>
                <span className="rounded bg-muted px-1.5 py-0.5 text-xs">{f.type}</span>
                {f.type === 'DYNAMIC' && f.envVar && (
                  <span className="font-mono text-xs text-muted-fg">{f.envVar}</span>
                )}
                {f.type === 'STATIC' && (
                  <span className="text-xs text-muted-fg">
                    {f.valueSet ? 'value set' : 'no value'}
                  </span>
                )}
                <span className="ml-auto text-xs text-muted-fg">
                  {f.scoringType === 'STATIC'
                    ? `${f.initialValue} pts`
                    : `${f.initialValue}→${f.minimumValue}`}{' '}
                  · {f.solves} {f.solves === 1 ? 'solve' : 'solves'}
                </span>
                {!disabled && (
                  <>
                    <Button
                      size="icon"
                      variant="ghost"
                      onClick={() => setEditing(f.id)}
                      aria-label={`Edit flag ${f.name}`}
                    >
                      <Pencil className="h-4 w-4" aria-hidden />
                    </Button>
                    <Button
                      size="icon"
                      variant="ghost"
                      onClick={() => remove.mutate(f.id)}
                      disabled={flags.length <= 1}
                      aria-label={`Delete flag ${f.name}`}
                    >
                      <Trash2 className="h-4 w-4 text-danger" aria-hidden />
                    </Button>
                  </>
                )}
              </li>
            ),
          )}
        </ul>
        {!disabled && flags.length < 5 && (
          <div className="rounded-md border border-dashed border-border p-3">
            <FlagForm
              label="Add flag"
              onSubmit={async (dto) => {
                await api.post(`/author/challenges/${challengeId}/flags`, dto);
                await refresh();
              }}
            />
          </div>
        )}
      </CardContent>
    </Card>
  );
}
