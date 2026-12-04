import {
  TwoFaCodeDto,
  TwoFaDisableDto,
  type RecoveryCodesView,
  type TwoFaSetupView,
} from '@flaghub/shared';
import { ShieldCheck, ShieldOff } from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';
import { CopyButton } from '@/components/CopyButton';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Field, FormError } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { api, errorMessage } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { applyServerErrors, useZodForm } from '@/lib/forms';
import { RecoveryCodes } from './RecoveryCodes';

type Step =
  | { kind: 'idle' }
  | { kind: 'setup'; data: TwoFaSetupView }
  | { kind: 'codes'; codes: string[] }
  | { kind: 'regenerate' }
  | { kind: 'disable' };

const codeInput = {
  inputMode: 'numeric' as const,
  autoComplete: 'one-time-code',
  maxLength: 6,
  className: 'w-40 font-mono tracking-widest',
};

function CodeForm({
  label,
  submit,
  onSuccess,
  onCancel,
}: {
  label: string;
  submit: (code: string) => Promise<RecoveryCodesView>;
  onSuccess: (r: RecoveryCodesView) => void | Promise<void>;
  onCancel: () => void;
}) {
  const form = useZodForm(TwoFaCodeDto, { defaultValues: { code: '' } });
  const { errors, isSubmitting } = form.formState;
  const onSubmit = form.handleSubmit(async ({ code }) => {
    try {
      await onSuccess(await submit(code));
    } catch (err) {
      applyServerErrors(form, err);
    }
  });
  return (
    <form onSubmit={onSubmit} noValidate className="space-y-3" aria-label={label}>
      <FormError message={errors.root?.server?.message} />
      <Field label="6-digit code from your app" error={errors.code?.message}>
        {(a) => <Input {...a} {...codeInput} {...form.register('code')} />}
      </Field>
      <div className="flex gap-2">
        <Button type="submit" disabled={isSubmitting}>
          {label}
        </Button>
        <Button type="button" variant="ghost" onClick={onCancel}>
          Cancel
        </Button>
      </div>
    </form>
  );
}

function DisableForm({ onDone, onCancel }: { onDone: () => Promise<void>; onCancel: () => void }) {
  const form = useZodForm(TwoFaDisableDto, { defaultValues: { password: '', code: '' } });
  const { errors, isSubmitting } = form.formState;
  const onSubmit = form.handleSubmit(async (dto) => {
    try {
      await api.post('/auth/2fa/disable', dto);
      toast.success('Two-factor authentication disabled');
      await onDone();
    } catch (err) {
      applyServerErrors(form, err);
    }
  });
  return (
    <form
      onSubmit={onSubmit}
      noValidate
      className="space-y-3"
      aria-label="Disable two-factor authentication"
    >
      <FormError message={errors.root?.server?.message} />
      <Field label="Password" error={errors.password?.message}>
        {(a) => (
          <Input
            {...a}
            type="password"
            autoComplete="current-password"
            {...form.register('password')}
          />
        )}
      </Field>
      <Field label="6-digit code from your app" error={errors.code?.message}>
        {(a) => <Input {...a} {...codeInput} {...form.register('code')} />}
      </Field>
      <div className="flex gap-2">
        <Button type="submit" variant="danger" disabled={isSubmitting}>
          Disable 2FA
        </Button>
        <Button type="button" variant="ghost" onClick={onCancel}>
          Cancel
        </Button>
      </div>
    </form>
  );
}

/** 2FA wizard (P7.10): QR + manual secret → confirm code → recovery codes; regenerate; disable. */
export function TwoFactorCard() {
  const { me, reloadMe } = useAuth();
  const [step, setStep] = useState<Step>({ kind: 'idle' });
  const [starting, setStarting] = useState(false);
  const enabled = !!me?.totpEnabled;
  const idle = () => setStep({ kind: 'idle' });

  const start = async () => {
    setStarting(true);
    try {
      setStep({ kind: 'setup', data: await api.post<TwoFaSetupView>('/auth/2fa/setup') });
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setStarting(false);
    }
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-base">
          Two-factor authentication
          {enabled ? <Badge variant="primary">On</Badge> : <Badge variant="outline">Off</Badge>}
        </CardTitle>
        <CardDescription>Require a code from an authenticator app when you log in.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {step.kind === 'codes' ? (
          <RecoveryCodes codes={step.codes} onDone={idle} />
        ) : step.kind === 'setup' ? (
          <div className="space-y-4">
            <ol className="list-decimal space-y-1 pl-5 text-sm">
              <li>
                Scan this QR code with an authenticator app (Google Authenticator, Aegis,
                1Password…).
              </li>
              <li>Enter the 6-digit code it shows to confirm.</li>
            </ol>
            <img
              src={step.data.qrDataUrl}
              alt="QR code for your authenticator app"
              className="h-44 w-44 rounded-md bg-white p-2"
            />
            <div className="flex flex-wrap items-center gap-2 text-sm">
              <span className="text-muted-fg">Can&apos;t scan? Enter this key:</span>
              <code
                className="break-all rounded bg-muted px-2 py-1 font-mono"
                aria-label="Secret key"
              >
                {step.data.secret}
              </code>
              <CopyButton text={step.data.secret} label="Copy secret key" />
            </div>
            <CodeForm
              label="Enable 2FA"
              submit={(code) => api.post<RecoveryCodesView>('/auth/2fa/enable', { code })}
              onSuccess={async (r) => {
                toast.success('Two-factor authentication enabled');
                await reloadMe();
                setStep({ kind: 'codes', codes: r.recoveryCodes });
              }}
              onCancel={idle}
            />
          </div>
        ) : step.kind === 'regenerate' ? (
          <CodeForm
            label="Generate new codes"
            submit={(code) => api.post<RecoveryCodesView>('/auth/2fa/recovery-codes', { code })}
            onSuccess={(r) => setStep({ kind: 'codes', codes: r.recoveryCodes })}
            onCancel={idle}
          />
        ) : step.kind === 'disable' ? (
          <DisableForm
            onDone={async () => {
              await reloadMe();
              idle();
            }}
            onCancel={idle}
          />
        ) : enabled ? (
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" onClick={() => setStep({ kind: 'regenerate' })}>
              New recovery codes
            </Button>
            <Button variant="outline" onClick={() => setStep({ kind: 'disable' })}>
              <ShieldOff className="h-4 w-4" aria-hidden /> Disable
            </Button>
          </div>
        ) : (
          <Button onClick={() => void start()} disabled={starting}>
            <ShieldCheck className="h-4 w-4" aria-hidden /> Set up 2FA
          </Button>
        )}
      </CardContent>
    </Card>
  );
}
