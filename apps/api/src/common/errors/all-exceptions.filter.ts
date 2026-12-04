import {
  type ArgumentsHost,
  Catch,
  type ExceptionFilter,
  HttpException,
  HttpStatus,
  Logger,
} from '@nestjs/common';
import type { ApiError, ErrorCode } from '@flaghub/shared';
import type { Request, Response } from 'express';
import { ZodValidationException } from 'nestjs-zod';
import { ZodError } from 'zod';
import { AppException } from './app.exception';

const STATUS_CODES: Partial<Record<number, ErrorCode>> = {
  400: 'VALIDATION_ERROR',
  401: 'UNAUTHORIZED',
  403: 'FORBIDDEN',
  404: 'NOT_FOUND',
  409: 'CONFLICT',
  413: 'VALIDATION_ERROR',
  415: 'VALIDATION_ERROR',
  429: 'RATE_LIMITED',
};

const REASONS: Record<number, string> = {
  400: 'Bad Request',
  401: 'Unauthorized',
  403: 'Forbidden',
  404: 'Not Found',
  409: 'Conflict',
  413: 'Payload Too Large',
  415: 'Unsupported Media Type',
  422: 'Unprocessable Entity',
  429: 'Too Many Requests',
  500: 'Internal Server Error',
  503: 'Service Unavailable',
};

/** Prisma error codes mapped without importing @prisma/client (keeps this filter standalone). */
const PRISMA_CODES: Record<string, { status: number; code: ErrorCode; message: string }> = {
  P2002: { status: 409, code: 'CONFLICT', message: 'Resource already exists' },
  P2025: { status: 404, code: 'NOT_FOUND', message: 'Resource not found' },
  P2003: { status: 409, code: 'CONFLICT', message: 'Related resource constraint failed' },
};

function zodDetails(err: ZodError) {
  return err.issues.map((i) => ({ path: i.path, message: i.message, code: i.code }));
}

/** Maps any thrown value to the canonical error envelope (§10.1). */
export function toApiError(exception: unknown, requestId?: string): ApiError {
  const base = (
    statusCode: number,
    message: string,
    code?: ErrorCode,
    details?: unknown,
  ): ApiError => ({
    statusCode,
    error: REASONS[statusCode] ?? 'Error',
    message,
    ...(code ? { code } : {}),
    ...(details !== undefined ? { details } : {}),
    ...(requestId ? { requestId } : {}),
  });

  if (exception instanceof ZodValidationException) {
    return base(
      400,
      'Validation failed',
      'VALIDATION_ERROR',
      zodDetails(exception.getZodError() as ZodError),
    );
  }
  if (exception instanceof ZodError) {
    return base(400, 'Validation failed', 'VALIDATION_ERROR', zodDetails(exception));
  }
  if (exception instanceof AppException) {
    return base(exception.getStatus(), exception.message, exception.code, exception.details);
  }
  if (exception instanceof HttpException) {
    const status = exception.getStatus();
    const res = exception.getResponse();
    let message = exception.message;
    if (typeof res === 'object' && res !== null && 'message' in res) {
      const m = (res as { message: unknown }).message;
      message = Array.isArray(m) ? m.join('; ') : String(m);
    }
    return base(status, message, STATUS_CODES[status]);
  }
  // http-errors style (body-parser: entity.too.large, entity.parse.failed, …): safe to expose 4xx.
  if (typeof exception === 'object' && exception !== null && 'status' in exception) {
    const e = exception as { status: unknown; expose?: unknown; type?: unknown; message?: unknown };
    if (typeof e.status === 'number' && e.status >= 400 && e.status < 500 && e.expose === true) {
      const message =
        e.type === 'entity.parse.failed'
          ? 'Malformed JSON body'
          : String(e.message ?? 'Bad request');
      return base(e.status, message, STATUS_CODES[e.status]);
    }
  }
  if (typeof exception === 'object' && exception !== null && 'code' in exception) {
    const code = (exception as { code: unknown }).code;
    const name = (exception as { constructor?: { name?: string } }).constructor?.name ?? '';
    if (typeof code === 'string' && name.startsWith('PrismaClient') && PRISMA_CODES[code]) {
      const m = PRISMA_CODES[code]!;
      return base(m.status, m.message, m.code);
    }
  }
  return base(500, 'Internal server error', 'INTERNAL_ERROR');
}

@Catch()
export class AllExceptionsFilter implements ExceptionFilter {
  private readonly logger = new Logger('ExceptionFilter');

  catch(exception: unknown, host: ArgumentsHost): void {
    if (host.getType() !== 'http') throw exception;
    const ctx = host.switchToHttp();
    const req = ctx.getRequest<Request & { id?: string }>();
    const res = ctx.getResponse<Response>();
    const body = toApiError(exception, typeof req.id === 'string' ? req.id : undefined);
    if (body.statusCode >= HttpStatus.INTERNAL_SERVER_ERROR) {
      this.logger.error({ err: exception, requestId: body.requestId }, 'Unhandled error');
    }
    if (!res.headersSent) res.status(body.statusCode).json(body);
  }
}
