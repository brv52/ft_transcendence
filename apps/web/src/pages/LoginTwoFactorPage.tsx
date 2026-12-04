import { RecoveryCodeSchema, TotpCode } from '@flaghub/shared';
import { useState } from 'react';
import { Navigate, useLocation, useNavigate } from 'react-router-dom';
import { z } from 'zod';
import { safeNext } from '@/lib/redirect';
import { Button } from '@/components/ui/button';
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import { Field, FormError } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { useAuth } from '@/lib/auth';
import { applyServerErrors, useZodForm } from '@/lib/forms';

const CodeForm = z.object({ code: TotpCode });
const RecoveryForm = z.object({ recoveryCode: RecoveryCodeSchema });

interface MfaState {
  mfaToken?: string;
  next?: string;
}

export function LoginTwoFactorPage() {
  const state = (useLocation().state ?? {}) as MfaState;
  const [mode, setMode] = useState<'code' | 'recovery'>('code');
  if (!state.mfaToken) return <Navigate to="/login" replace />;
  return (
    <Card className="mx-auto max-w-md">
      <CardHeader>
        <CardTitle>Two-factor authentication</CardTitle>
        <CardDescription>
          {mode === 'code'
            ? 'Enter the 6-digit code from your authenticator app.'
            : 'Enter one of your recovery codes.'}
        </CardDescription>
      </CardHeader>
      {mode === 'code' ? (
        <CodeStep
          mfaToken={state.mfaToken}
          next={safeNext(state.next ?? null)}
          onSwitch={() => setMode('recovery')}
        />
      ) : (
        <RecoveryStep
          mfaToken={state.mfaToken}
          next={safeNext(state.next ?? null)}
          onSwitch={() => setMode('code')}
        />
      )}
    </Card>
  );
}

function useFinish(next: string) {
  const navigate = useNavigate();
  return () => navigate(next, { replace: true });
}

function CodeStep({
  mfaToken,
  next,
  onSwitch,
}: {
  mfaToken: string;
  next: string;
  onSwitch: () => void;
}) {
  const { verifyMfa } = useAuth();
  const finish = useFinish(next);
  const form = useZodForm(CodeForm, { defaultValues: { code: '' } });
  const { errors, isSubmitting } = form.formState;
  const onSubmit = form.handleSubmit(async ({ code }) => {
    try {
      await verifyMfa({ mfaToken, code });
      finish();
    } catch (err) {
      applyServerErrors(form, err);
    }
  });
  return (
    <form onSubmit={onSubmit} noValidate>
      <CardContent className="grid gap-4">
        <FormError message={errors.root?.server?.message} />
        <Field label="Authentication code" error={errors.code?.message}>
          {(a11y) => (
            <Input
              {...a11y}
              inputMode="numeric"
              autoComplete="one-time-code"
              maxLength={6}
              autoFocus
              className="font-mono tracking-widest"
              {...form.register('code')}
            />
          )}
        </Field>
      </CardContent>
      <CardFooter className="flex-col gap-3">
        <Button type="submit" className="w-full" disabled={isSubmitting}>
          {isSubmitting ? 'Verifying…' : 'Verify'}
        </Button>
        <Button type="button" variant="link" onClick={onSwitch}>
          Use a recovery code instead
        </Button>
      </CardFooter>
    </form>
  );
}

function RecoveryStep({
  mfaToken,
  next,
  onSwitch,
}: {
  mfaToken: string;
  next: string;
  onSwitch: () => void;
}) {
  const { verifyMfa } = useAuth();
  const finish = useFinish(next);
  const form = useZodForm(RecoveryForm, { defaultValues: { recoveryCode: '' } });
  const { errors, isSubmitting } = form.formState;
  const onSubmit = form.handleSubmit(async ({ recoveryCode }) => {
    try {
      await verifyMfa({ mfaToken, recoveryCode });
      finish();
    } catch (err) {
      applyServerErrors(form, err);
    }
  });
  return (
    <form onSubmit={onSubmit} noValidate>
      <CardContent className="grid gap-4">
        <FormError message={errors.root?.server?.message} />
        <Field
          label="Recovery code"
          error={errors.recoveryCode?.message}
          hint="Format: XXXXX-XXXXX. Each code works once."
        >
          {(a11y) => (
            <Input
              {...a11y}
              autoComplete="off"
              autoFocus
              className="font-mono uppercase"
              {...form.register('recoveryCode')}
            />
          )}
        </Field>
      </CardContent>
      <CardFooter className="flex-col gap-3">
        <Button type="submit" className="w-full" disabled={isSubmitting}>
          {isSubmitting ? 'Verifying…' : 'Verify'}
        </Button>
        <Button type="button" variant="link" onClick={onSwitch}>
          Use the authenticator app
        </Button>
      </CardFooter>
    </form>
  );
}
