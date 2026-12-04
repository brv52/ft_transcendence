import {
  type AuthorChallengeView,
  CHALLENGE,
  DIFFICULTIES,
  FLAG_TYPES,
  INSTANCE_TYPES,
  SCORING_TYPES,
} from '@flaghub/shared';
import { useForm } from 'react-hook-form';
import { DIFFICULTY_LABEL } from '@/components/challenges/meta';
import { Markdown } from '@/components/Markdown';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Field, FormError } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { Select } from '@/components/ui/select';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Textarea } from '@/components/ui/textarea';
import { applyServerErrors } from '@/lib/forms';
import {
  challengeResolver,
  type ChallengeFormValues,
  cleanChallenge,
  formDefaults,
  slugify,
} from '@/lib/author';
import { useCategories } from '@/lib/queries';

const FLAG_HELP: Record<string, string> = {
  STATIC: 'One exact flag, stored hashed. Players submit it verbatim.',
  REGEX: 'Any submission matching the pattern (anchored, case-sensitive) is accepted.',
  DYNAMIC: 'A unique flag per team, derived from the slug and injected into the instance.',
};

/**
 * Challenge editor (P7.11). Validates with the shared create/patch schema; `disabled` renders the
 * whole form read-only (authors cannot change published challenges).
 */
export function ChallengeForm({
  challenge,
  disabled,
  onSave,
}: {
  challenge?: AuthorChallengeView;
  disabled?: boolean;
  onSave: (payload: Record<string, unknown>) => Promise<unknown>;
}) {
  const editing = !!challenge;
  const categories = useCategories();
  const form = useForm<ChallengeFormValues>({
    mode: 'onTouched',
    defaultValues: formDefaults(challenge),
    resolver: challengeResolver(editing),
  });
  const { errors, isSubmitting, isDirty } = form.formState;
  const [flagType, instanceType, scoringType, description] = form.watch([
    'flagType',
    'instanceType',
    'scoringType',
    'description',
  ]);
  const slugLocked = editing && (challenge.state === 'PUBLISHED' || challenge.state === 'ARCHIVED');

  const onSubmit = form.handleSubmit(async (values) => {
    try {
      await onSave(cleanChallenge(values));
      form.reset({ ...values, flag: '' });
    } catch (err) {
      applyServerErrors(form, err);
    }
  });
  const num = { valueAsNumber: true } as const;

  return (
    <form onSubmit={onSubmit} noValidate aria-label="Challenge editor" className="space-y-6">
      <fieldset disabled={disabled || isSubmitting} className="space-y-6">
        <FormError message={errors.root?.server?.message} />
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Details</CardTitle>
          </CardHeader>
          <CardContent className="grid gap-4 sm:grid-cols-2">
            <Field label="Title" error={errors.title?.message}>
              {(a) => (
                <Input
                  {...a}
                  {...form.register('title', {
                    onBlur: (e: { target: { value: string } }) => {
                      if (!editing && !form.getValues('slug'))
                        form.setValue('slug', slugify(e.target.value), { shouldValidate: true });
                    },
                  })}
                />
              )}
            </Field>
            <Field
              label="Slug"
              error={errors.slug?.message}
              hint={
                slugLocked
                  ? 'Fixed once published (dynamic flags derive from it).'
                  : 'Used in URLs and dynamic flags.'
              }
            >
              {(a) => (
                <Input
                  {...a}
                  className="font-mono"
                  readOnly={slugLocked}
                  {...form.register('slug')}
                />
              )}
            </Field>
            <Field label="Category" error={errors.categoryId?.message}>
              {(a) => (
                <Select {...a} {...form.register('categoryId')}>
                  <option value="">Choose…</option>
                  {categories.data?.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </Select>
              )}
            </Field>
            <Field label="Difficulty" error={errors.difficulty?.message}>
              {(a) => (
                <Select {...a} {...form.register('difficulty')}>
                  {DIFFICULTIES.map((d) => (
                    <option key={d} value={d}>
                      {DIFFICULTY_LABEL[d]}
                    </option>
                  ))}
                </Select>
              )}
            </Field>
            <div className="sm:col-span-2">
              <Tabs defaultValue="write">
                <div className="mb-2 flex items-center justify-between">
                  <span className="text-sm font-medium">Description (Markdown)</span>
                  <TabsList>
                    <TabsTrigger value="write">Write</TabsTrigger>
                    <TabsTrigger value="preview">Preview</TabsTrigger>
                  </TabsList>
                </div>
                <TabsContent value="write">
                  <Field
                    label={<span className="sr-only">Description</span>}
                    error={errors.description?.message}
                    hint={`${description.length.toLocaleString()} / ${CHALLENGE.descriptionMax.toLocaleString()}`}
                  >
                    {(a) => (
                      <Textarea
                        {...a}
                        rows={10}
                        className="font-mono"
                        {...form.register('description')}
                      />
                    )}
                  </Field>
                </TabsContent>
                <TabsContent value="preview">
                  <div
                    className="min-h-[10rem] rounded-md border border-border p-3"
                    aria-label="Description preview"
                  >
                    {description.trim() ? (
                      <Markdown>{description}</Markdown>
                    ) : (
                      <p className="text-sm text-muted-fg">Nothing to preview.</p>
                    )}
                  </div>
                </TabsContent>
              </Tabs>
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="text-base">Scoring</CardTitle>
          </CardHeader>
          <CardContent className="grid gap-4 sm:grid-cols-4">
            <Field label="Scoring" error={errors.scoringType?.message}>
              {(a) => (
                <Select {...a} {...form.register('scoringType')}>
                  {SCORING_TYPES.map((t) => (
                    <option key={t} value={t}>
                      {t === 'STATIC' ? 'Static' : 'Dynamic (decays)'}
                    </option>
                  ))}
                </Select>
              )}
            </Field>
            <Field
              label={scoringType === 'STATIC' ? 'Points' : 'Initial value'}
              error={errors.initialValue?.message}
            >
              {(a) => <Input {...a} type="number" {...form.register('initialValue', num)} />}
            </Field>
            {scoringType === 'DYNAMIC' && (
              <>
                <Field label="Minimum value" error={errors.minimumValue?.message}>
                  {(a) => <Input {...a} type="number" {...form.register('minimumValue', num)} />}
                </Field>
                <Field
                  label="Decay (solves)"
                  error={errors.decay?.message}
                  hint="Solves to reach the minimum."
                >
                  {(a) => <Input {...a} type="number" {...form.register('decay', num)} />}
                </Field>
              </>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="text-base">Flag</CardTitle>
          </CardHeader>
          <CardContent className="grid gap-4 sm:grid-cols-2">
            <Field label="Flag type" error={errors.flagType?.message} hint={FLAG_HELP[flagType]}>
              {(a) => (
                <Select {...a} {...form.register('flagType')}>
                  {FLAG_TYPES.map((t) => (
                    <option key={t} value={t}>
                      {t[0] + t.slice(1).toLowerCase()}
                    </option>
                  ))}
                </Select>
              )}
            </Field>
            <Field label="Flag prefix" error={errors.flagPrefix?.message}>
              {(a) => <Input {...a} className="font-mono" {...form.register('flagPrefix')} />}
            </Field>
            {flagType === 'STATIC' && (
              <Field
                label="Flag"
                error={errors.flag?.message}
                hint={
                  challenge?.flagSet && challenge.flagType === 'STATIC'
                    ? 'A flag is set. Leave empty to keep it.'
                    : undefined
                }
              >
                {(a) => (
                  <Input
                    {...a}
                    className="font-mono"
                    autoComplete="off"
                    spellCheck={false}
                    {...form.register('flag')}
                  />
                )}
              </Field>
            )}
            {flagType === 'REGEX' && (
              <Field label="Pattern" error={errors.flagRegex?.message}>
                {(a) => (
                  <Input
                    {...a}
                    className="font-mono"
                    spellCheck={false}
                    {...form.register('flagRegex')}
                  />
                )}
              </Field>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="text-base">Instance</CardTitle>
          </CardHeader>
          <CardContent className="grid gap-4 sm:grid-cols-4">
            <Field label="Instance type" error={errors.instanceType?.message}>
              {(a) => (
                <Select {...a} {...form.register('instanceType')}>
                  {INSTANCE_TYPES.map((t) => (
                    <option key={t} value={t}>
                      {t === 'NONE' ? 'None (static files only)' : t}
                    </option>
                  ))}
                </Select>
              )}
            </Field>
            {instanceType !== 'NONE' && (
              <>
                <Field
                  label="Image"
                  error={errors.imageName?.message}
                  hint="flaghub/chal-<name>:<tag>"
                  className="sm:col-span-2"
                >
                  {(a) => <Input {...a} className="font-mono" {...form.register('imageName')} />}
                </Field>
                <Field label="Internal port" error={errors.internalPort?.message}>
                  {(a) => <Input {...a} type="number" {...form.register('internalPort', num)} />}
                </Field>
                <Field
                  label="Lifetime (seconds)"
                  error={errors.instanceTtlSec?.message}
                  hint={`${CHALLENGE.minInstanceTtlSec}–${CHALLENGE.maxInstanceTtlSec}; empty = platform default`}
                >
                  {(a) => <Input {...a} type="number" {...form.register('instanceTtlSec', num)} />}
                </Field>
              </>
            )}
          </CardContent>
        </Card>
      </fieldset>
      {!disabled && (
        <Button type="submit" disabled={isSubmitting || (editing && !isDirty)}>
          {editing ? 'Save changes' : 'Create draft'}
        </Button>
      )}
    </form>
  );
}
