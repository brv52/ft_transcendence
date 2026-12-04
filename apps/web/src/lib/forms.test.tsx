import { act, renderHook } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { ApiError } from './api';
import { applyServerErrors, useZodForm } from './forms';

const Schema = z.object({ name: z.string().min(3), email: z.string().email() });

/** react-hook-form only tracks formState fields read during render. */
const useForm = () => {
  const form = useZodForm(Schema, { defaultValues: { name: '', email: '' } });
  void form.formState.errors;
  return form;
};

describe('forms', () => {
  it('validates with the shared schema', async () => {
    const { result } = renderHook(() => useForm());
    let ok = true;
    await act(async () => {
      ok = await result.current.trigger();
    });
    expect(ok).toBe(false);
    expect(result.current.formState.errors.name?.message).toMatch(/at least 3/);
  });

  it('maps server field issues onto fields; unknown fields fall back to a root error', () => {
    const { result } = renderHook(() => useForm());
    act(() => {
      expect(
        applyServerErrors(
          result.current,
          new ApiError(409, 'Conflict', 'CONFLICT', [
            { path: ['email'], message: 'Email already in use' },
          ]),
        ),
      ).toBeNull();
    });
    expect(result.current.formState.errors.email?.message).toBe('Email already in use');

    act(() => {
      expect(
        applyServerErrors(
          result.current,
          new ApiError(400, 'Bad', 'VALIDATION_ERROR', [{ path: ['other'], message: 'x' }]),
        ),
      ).toBe('Bad');
    });
    expect(result.current.formState.errors.root?.server?.message).toBe('Bad');

    act(() => {
      applyServerErrors(result.current, new Error('network'));
    });
    expect(result.current.formState.errors.root?.server?.message).toMatch(/Something went wrong/);
  });
});
