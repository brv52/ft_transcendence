import { HttpException, HttpStatus } from '@nestjs/common';
import type { ErrorCode } from '@flaghub/shared';

/** HttpException carrying a machine-readable `code` (and optional details) for clients. */
export class AppException extends HttpException {
  constructor(
    status: HttpStatus,
    public readonly code: ErrorCode,
    message: string,
    public readonly details?: unknown,
  ) {
    super({ message, code, details }, status);
  }

  static badRequest(message: string, details?: unknown) {
    return new AppException(HttpStatus.BAD_REQUEST, 'VALIDATION_ERROR', message, details);
  }
  static unauthorized(message = 'Unauthorized', code: ErrorCode = 'UNAUTHORIZED') {
    return new AppException(HttpStatus.UNAUTHORIZED, code, message);
  }
  static forbidden(message = 'Forbidden') {
    return new AppException(HttpStatus.FORBIDDEN, 'FORBIDDEN', message);
  }
  static notFound(message = 'Not found') {
    return new AppException(HttpStatus.NOT_FOUND, 'NOT_FOUND', message);
  }
  static conflict(message: string, details?: unknown) {
    return new AppException(HttpStatus.CONFLICT, 'CONFLICT', message, details);
  }
  static rateLimited(message = 'Too many requests') {
    return new AppException(HttpStatus.TOO_MANY_REQUESTS, 'RATE_LIMITED', message);
  }
}
