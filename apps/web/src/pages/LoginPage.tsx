import { LoginDto } from '@flaghub/shared';
import { Link, useLocation, useNavigate } from 'react-router-dom';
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

export function LoginPage() {
  const { login } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const next = safeNext(new URLSearchParams(location.search).get('next'));
  const form = useZodForm(LoginDto, { defaultValues: { login: '', password: '' } });
  const { errors, isSubmitting } = form.formState;

  const onSubmit = form.handleSubmit(async (values) => {
    try {
      const step = await login(values);
      // The MFA token stays in router state: never in the URL or storage.
      if (step) navigate('/login/2fa', { state: { mfaToken: step.mfaToken, next } });
      else navigate(next, { replace: true });
    } catch (err) {
      applyServerErrors(form, err);
    }
  });

  return (
    <Card className="mx-auto max-w-md">
      <CardHeader>
        <CardTitle>Log in</CardTitle>
        <CardDescription>Welcome back. Your flags are waiting.</CardDescription>
      </CardHeader>
      <form onSubmit={onSubmit} noValidate>
        <CardContent className="grid gap-4">
          <FormError message={errors.root?.server?.message} />
          <Field label="Username or email" error={errors.login?.message}>
            {(a11y) => (
              <Input {...a11y} autoComplete="username" autoFocus {...form.register('login')} />
            )}
          </Field>
          <Field label="Password" error={errors.password?.message}>
            {(a11y) => (
              <Input
                {...a11y}
                type="password"
                autoComplete="current-password"
                {...form.register('password')}
              />
            )}
          </Field>
        </CardContent>
        <CardFooter className="flex-col gap-3">
          <Button type="submit" className="w-full" disabled={isSubmitting}>
            {isSubmitting ? 'Logging in…' : 'Log in'}
          </Button>
          <p className="text-sm text-muted-fg">
            No account?{' '}
            <Link to="/register" className="text-primary hover:underline">
              Register
            </Link>
          </p>
        </CardFooter>
      </form>
    </Card>
  );
}
