import { z } from 'zod';

export const Username = z
  .string()
  .min(3)
  .max(20)
  .regex(/^[a-zA-Z0-9_-]+$/, 'Only letters, digits, "_" and "-"');

export const Email = z.string().trim().email().max(254);

export const Password = z
  .string()
  .min(10)
  .max(128)
  .regex(/[a-z]/, 'Must contain a lowercase letter')
  .regex(/[A-Z]/, 'Must contain an uppercase letter')
  .regex(/[0-9]/, 'Must contain a digit');

export const RegisterDto = z.object({
  email: Email,
  username: Username,
  password: Password,
  acceptTerms: z.literal(true, {
    errorMap: () => ({ message: 'You must accept the Terms of Service and Privacy Policy' }),
  }),
});
export type RegisterDto = z.infer<typeof RegisterDto>;

export const LoginDto = z.object({
  login: z.string().trim().min(3).max(254),
  password: z.string().min(1).max(128),
});
export type LoginDto = z.infer<typeof LoginDto>;

export const TotpCode = z.string().regex(/^\d{6}$/, 'Enter the 6-digit code');
export const RecoveryCodeSchema = z
  .string()
  .trim()
  .toUpperCase()
  .pipe(z.string().regex(/^[A-Z0-9]{5}-[A-Z0-9]{5}$/, 'Format: XXXXX-XXXXX'));

export const MfaVerifyDto = z
  .object({
    mfaToken: z.string().min(1).max(2048),
    code: TotpCode.optional(),
    recoveryCode: RecoveryCodeSchema.optional(),
  })
  .refine((v) => (v.code === undefined) !== (v.recoveryCode === undefined), {
    message: 'Provide exactly one of code or recoveryCode',
    path: ['code'],
  });
export type MfaVerifyDto = z.infer<typeof MfaVerifyDto>;

export const PasswordChangeDto = z
  .object({ currentPassword: z.string().min(1).max(128), newPassword: Password })
  .refine((v) => v.currentPassword !== v.newPassword, {
    message: 'New password must differ from the current one',
    path: ['newPassword'],
  });
export type PasswordChangeDto = z.infer<typeof PasswordChangeDto>;

export const TwoFaCodeDto = z.object({ code: TotpCode });
export type TwoFaCodeDto = z.infer<typeof TwoFaCodeDto>;

export const TwoFaDisableDto = z.object({ password: z.string().min(1).max(128), code: TotpCode });
export type TwoFaDisableDto = z.infer<typeof TwoFaDisableDto>;
