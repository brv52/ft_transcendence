import { zodResolver } from '@hookform/resolvers/zod';
import {
  type FieldValues,
  type Path,
  type UseFormProps,
  type UseFormReturn,
  useForm,
} from 'react-hook-form';
import type { z } from 'zod';
import { ApiError, errorMessage } from './api';

/** react-hook-form wired to a shared zod schema (§15.2): the client validates exactly like the API. */
export function useZodForm<S extends z.ZodTypeAny>(
  schema: S,
  props: Omit<UseFormProps<z.input<S>>, 'resolver'> = {},
): UseFormReturn<z.input<S>, unknown, z.output<S>> {
  return useForm<z.input<S>, unknown, z.output<S>>({
    mode: 'onTouched',
    ...props,
    resolver: zodResolver(schema),
  });
}

/**
 * Maps a server error onto the form: zod `details` become field errors, anything else a root
 * error shown above the submit button. Returns the root message (if any) for convenience.
 */
export function applyServerErrors<T extends FieldValues>(
  form: UseFormReturn<T, unknown, unknown>,
  err: unknown,
): string | null {
  if (err instanceof ApiError) {
    const known = new Set(Object.keys(form.getValues()));
    let mapped = 0;
    for (const issue of err.fieldIssues) {
      const name = issue.path.join('.');
      if (issue.path.length && known.has(String(issue.path[0]))) {
        form.setError(name as Path<T>, { type: 'server', message: issue.message });
        mapped += 1;
      }
    }
    if (mapped > 0) return null;
  }
  const message = errorMessage(err);
  form.setError('root.server' as Path<T>, { type: 'server', message });
  return message;
}
