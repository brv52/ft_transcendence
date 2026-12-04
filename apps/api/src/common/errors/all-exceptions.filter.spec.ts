import {
  BadRequestException,
  ForbiddenException,
  HttpException,
  NotFoundException,
} from '@nestjs/common';
import type { ArgumentsHost } from '@nestjs/common';
import { z } from 'zod';
import { createZodValidationPipe } from 'nestjs-zod';
import { AllExceptionsFilter, toApiError } from './all-exceptions.filter';
import { AppException } from './app.exception';

class PrismaClientKnownRequestError extends Error {
  constructor(public code: string) {
    super('prisma');
  }
}

describe('toApiError', () => {
  it('maps zod validation errors to 400 VALIDATION_ERROR with issue details', async () => {
    const Pipe = createZodValidationPipe();
    const schema = z.object({ name: z.string().min(3) });
    let err: unknown;
    try {
      await new Pipe(schema).transform({ name: 'x' }, { type: 'body' });
    } catch (e) {
      err = e;
    }
    const body = toApiError(err, 'req-1');
    expect(body).toMatchObject({
      statusCode: 400,
      error: 'Bad Request',
      code: 'VALIDATION_ERROR',
      requestId: 'req-1',
    });
    expect(body.details).toEqual([expect.objectContaining({ path: ['name'], code: 'too_small' })]);
  });

  it('maps a raw ZodError too', () => {
    const r = z.string().safeParse(1);
    expect(toApiError(!r.success && r.error)).toMatchObject({
      statusCode: 400,
      code: 'VALIDATION_ERROR',
    });
  });

  it('keeps AppException code, message and details', () => {
    const body = toApiError(
      new AppException(409, 'CONFLICT', 'Username taken', { field: 'username' }),
    );
    expect(body).toEqual({
      statusCode: 409,
      error: 'Conflict',
      message: 'Username taken',
      code: 'CONFLICT',
      details: { field: 'username' },
    });
  });

  it('has convenient AppException factories', () => {
    expect(toApiError(AppException.unauthorized())).toMatchObject({
      statusCode: 401,
      code: 'UNAUTHORIZED',
    });
    expect(toApiError(AppException.unauthorized('2FA', 'MFA_REQUIRED'))).toMatchObject({
      code: 'MFA_REQUIRED',
    });
    expect(toApiError(AppException.forbidden())).toMatchObject({
      statusCode: 403,
      code: 'FORBIDDEN',
    });
    expect(toApiError(AppException.notFound())).toMatchObject({
      statusCode: 404,
      code: 'NOT_FOUND',
    });
    expect(toApiError(AppException.conflict('x'))).toMatchObject({ statusCode: 409 });
    expect(toApiError(AppException.rateLimited())).toMatchObject({
      statusCode: 429,
      code: 'RATE_LIMITED',
    });
    expect(toApiError(AppException.badRequest('bad', [1]))).toMatchObject({
      statusCode: 400,
      details: [1],
    });
  });

  it('maps Nest HttpExceptions to codes by status', () => {
    expect(toApiError(new NotFoundException('Cannot GET /x'))).toMatchObject({
      statusCode: 404,
      code: 'NOT_FOUND',
      message: 'Cannot GET /x',
    });
    expect(toApiError(new ForbiddenException())).toMatchObject({
      statusCode: 403,
      code: 'FORBIDDEN',
    });
    expect(toApiError(new BadRequestException(['a', 'b']))).toMatchObject({ message: 'a; b' });
    expect(toApiError(new HttpException('teapot', 418))).toEqual({
      statusCode: 418,
      error: 'Error',
      message: 'teapot',
    });
  });

  it('maps Prisma known errors without leaking internals', () => {
    expect(toApiError(new PrismaClientKnownRequestError('P2002'))).toMatchObject({
      statusCode: 409,
      code: 'CONFLICT',
    });
    expect(toApiError(new PrismaClientKnownRequestError('P2025'))).toMatchObject({
      statusCode: 404,
      code: 'NOT_FOUND',
    });
    expect(toApiError(new PrismaClientKnownRequestError('P9999'))).toMatchObject({
      statusCode: 500,
    });
  });

  it('maps exposable http-errors (body-parser) and hides non-exposable ones', () => {
    const tooLarge = Object.assign(new Error('request entity too large'), {
      status: 413,
      expose: true,
      type: 'entity.too.large',
    });
    expect(toApiError(tooLarge)).toMatchObject({
      statusCode: 413,
      code: 'VALIDATION_ERROR',
      message: 'request entity too large',
    });
    const parse = Object.assign(new Error('Unexpected token } in JSON at position 3'), {
      status: 400,
      expose: true,
      type: 'entity.parse.failed',
    });
    expect(toApiError(parse)).toMatchObject({ statusCode: 400, message: 'Malformed JSON body' });
    expect(toApiError(Object.assign(new Error('x'), { status: 400, expose: false }))).toMatchObject(
      { statusCode: 500 },
    );
    expect(toApiError(Object.assign(new Error('x'), { status: 503, expose: true }))).toMatchObject({
      statusCode: 500,
    });
    expect(toApiError({ status: 'bad' })).toMatchObject({ statusCode: 500 });
  });

  it('hides unknown errors behind a generic 500', () => {
    const body = toApiError(new Error('db password is hunter2'));
    expect(body).toEqual({
      statusCode: 500,
      error: 'Internal Server Error',
      message: 'Internal server error',
      code: 'INTERNAL_ERROR',
    });
    expect(toApiError('string thrown')).toMatchObject({ statusCode: 500 });
    expect(toApiError(null)).toMatchObject({ statusCode: 500 });
    expect(toApiError({ code: 'P2002' })).toMatchObject({ statusCode: 500 });
  });
});

describe('AllExceptionsFilter', () => {
  const host = (req: object, res: object, type = 'http') =>
    ({
      getType: () => type,
      switchToHttp: () => ({ getRequest: () => req, getResponse: () => res }),
    }) as unknown as ArgumentsHost;

  const mkRes = () => {
    const res = { headersSent: false, status: jest.fn(), json: jest.fn() };
    res.status.mockReturnValue(res);
    return res;
  };

  it('writes the envelope with the request id', () => {
    const res = mkRes();
    new AllExceptionsFilter().catch(new NotFoundException(), host({ id: 'abc' }, res));
    expect(res.status).toHaveBeenCalledWith(404);
    expect(res.json).toHaveBeenCalledWith(
      expect.objectContaining({ requestId: 'abc', code: 'NOT_FOUND' }),
    );
  });

  it('logs 5xx errors and does not write when headers were sent', () => {
    const res = { ...mkRes(), headersSent: true };
    const filter = new AllExceptionsFilter();
    const spy = jest
      .spyOn((filter as unknown as { logger: { error: () => void } }).logger, 'error')
      .mockImplementation();
    filter.catch(new Error('boom'), host({}, res));
    expect(spy).toHaveBeenCalled();
    expect(res.status).not.toHaveBeenCalled();
  });

  it('rethrows for non-http contexts', () => {
    expect(() => new AllExceptionsFilter().catch(new Error('x'), host({}, {}, 'ws'))).toThrow('x');
  });
});
