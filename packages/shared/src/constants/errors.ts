/** Machine-readable error codes returned in the `code` field of API errors (§10.1). */
export const ERROR_CODES = [
  'VALIDATION_ERROR',
  'UNAUTHORIZED',
  'MFA_REQUIRED',
  'FORBIDDEN',
  'NOT_FOUND',
  'CONFLICT',
  'RATE_LIMITED',
  'CTF_NOT_RUNNING',
  'INSTANCE_LIMIT',
  'ATTACKBOX_LIMIT',
  'ORCHESTRATOR_UNAVAILABLE',
  'BANNED',
  'INTERNAL_ERROR',
] as const;
export type ErrorCode = (typeof ERROR_CODES)[number];

/** Canonical API error envelope. */
export interface ApiError {
  statusCode: number;
  error: string;
  message: string;
  code?: ErrorCode;
  details?: unknown;
  requestId?: string;
}

export function isApiError(value: unknown): value is ApiError {
  if (typeof value !== 'object' || value === null) return false;
  const v = value as Record<string, unknown>;
  return (
    typeof v.statusCode === 'number' && typeof v.error === 'string' && typeof v.message === 'string'
  );
}
