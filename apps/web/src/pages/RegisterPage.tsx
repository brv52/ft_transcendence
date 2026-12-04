import { RegisterDto } from '@flaghub/shared';
import { Controller } from 'react-hook-form';
import { Link, useNavigate } from 'react-router-dom';
import { Button } from '@/components/ui/button';
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import { Checkbox } from '@/components/ui/checkbox';
import { Field, FormError } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { useAuth } from '@/lib/auth';
import { applyServerErrors, useZodForm } from '@/lib/forms';

export function RegisterPage() {
  const { register: signUp } = useAuth();
  const navigate = useNavigate();
  const form = useZodForm(RegisterDto, {
    defaultValues: { email: '', username: '', password: '', acceptTerms: false as unknown as true },
  });
  const { errors, isSubmitting } = form.formState;

  const onSubmit = form.handleSubmit(async (values) => {
    try {
      await signUp(values);
      navigate('/team', { replace: true });
    } catch (err) {
      applyServerErrors(form, err);
    }
  });

  return (
    <Card className="mx-auto max-w-md">
      <CardHeader>
        <CardTitle>Create an account</CardTitle>
        <CardDescription>Then create or join a team to start scoring.</CardDescription>
      </CardHeader>
      <form onSubmit={onSubmit} noValidate>
        <CardContent className="grid gap-4">
          <FormError message={errors.root?.server?.message} />
          <Field label="Email" error={errors.email?.message}>
            {(a11y) => (
              <Input
                {...a11y}
                type="email"
                autoComplete="email"
                autoFocus
                {...form.register('email')}
              />
            )}
          </Field>
          <Field
            label="Username"
            error={errors.username?.message}
            hint="3–20 letters, digits, “_” or “-”. Shown publicly."
          >
            {(a11y) => <Input {...a11y} autoComplete="username" {...form.register('username')} />}
          </Field>
          <Field
            label="Password"
            error={errors.password?.message}
            hint="At least 10 characters with upper- and lowercase letters and a digit."
          >
            {(a11y) => (
              <Input
                {...a11y}
                type="password"
                autoComplete="new-password"
                {...form.register('password')}
              />
            )}
          </Field>
          <div className="grid gap-2">
            <div className="flex items-start gap-2">
              <Controller
                control={form.control}
                name="acceptTerms"
                render={({ field }) => (
                  <Checkbox
                    id="acceptTerms"
                    checked={field.value === true}
                    onCheckedChange={(v) => field.onChange(v === true)}
                    onBlur={field.onBlur}
                    aria-invalid={!!errors.acceptTerms}
                    aria-describedby={errors.acceptTerms ? 'acceptTerms-error' : undefined}
                  />
                )}
              />
              <label htmlFor="acceptTerms" className="text-sm leading-tight">
                I accept the{' '}
                <Link to="/terms" target="_blank" className="text-primary hover:underline">
                  Terms of Service
                </Link>{' '}
                and the{' '}
                <Link to="/privacy" target="_blank" className="text-primary hover:underline">
                  Privacy Policy
                </Link>
                .
              </label>
            </div>
            {errors.acceptTerms && (
              <p id="acceptTerms-error" role="alert" className="text-xs text-danger">
                {errors.acceptTerms.message}
              </p>
            )}
          </div>
        </CardContent>
        <CardFooter className="flex-col gap-3">
          <Button type="submit" className="w-full" disabled={isSubmitting}>
            {isSubmitting ? 'Creating account…' : 'Create account'}
          </Button>
          <p className="text-sm text-muted-fg">
            Already registered?{' '}
            <Link to="/login" className="text-primary hover:underline">
              Log in
            </Link>
          </p>
        </CardFooter>
      </form>
    </Card>
  );
}
