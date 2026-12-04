import {
  Body,
  Controller,
  Get,
  HttpStatus,
  type INestApplication,
  Module,
  Post,
} from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { createZodDto } from 'nestjs-zod';
import request from 'supertest';
import { z } from 'zod';
import { CoreModule } from '../../src/core.module';
import { configureApp } from '../../src/app.setup';
import { AppException } from '../../src/common/errors/app.exception';
import { HealthService } from '../../src/health/health.service';
import { testEnv } from '../helpers/env';

class EchoDto extends createZodDto(
  z.object({ name: z.string().min(3), age: z.number().int().optional() }),
) {}

@Controller('test')
class TestController {
  @Post('echo')
  echo(@Body() dto: EchoDto) {
    return dto;
  }
  @Get('boom')
  boom() {
    throw new Error('secret internals');
  }
  @Get('conflict')
  conflict() {
    throw new AppException(HttpStatus.CONFLICT, 'CONFLICT', 'Already exists', { field: 'name' });
  }
}

@Module({ controllers: [TestController] })
class TestModule {}

describe('HTTP pipeline (no external services)', () => {
  let app: INestApplication;

  beforeAll(async () => {
    Object.assign(process.env, testEnv());
    const mod = await Test.createTestingModule({ imports: [CoreModule, TestModule] }).compile();
    app = mod.createNestApplication({ logger: false });
    configureApp(app);
    await app.init();
  });

  afterAll(() => app.close());

  it('GET /api/v1/health → 200 {status:ok}', async () => {
    const res = await request(app.getHttpServer()).get('/api/v1/health').expect(200);
    expect(res.body).toEqual({ status: 'ok' });
  });

  it('GET /api/v1/health/ready → 200, then 503 when a dependency fails', async () => {
    await request(app.getHttpServer()).get('/api/v1/health/ready').expect(200);
    app.get(HealthService).register('db', () => Promise.reject(new Error('down')));
    const res = await request(app.getHttpServer()).get('/api/v1/health/ready').expect(503);
    expect(res.body.checks.db).toMatchObject({ status: 'error', error: 'down' });
    app.get(HealthService).register('db', async () => undefined);
  });

  it('serves only under the /api/v1 prefix', async () => {
    await request(app.getHttpServer()).get('/health').expect(404);
  });

  it('returns the error envelope with a request id for unknown routes', async () => {
    const res = await request(app.getHttpServer()).get('/api/v1/nope').expect(404);
    expect(res.body).toMatchObject({ statusCode: 404, error: 'Not Found', code: 'NOT_FOUND' });
    expect(res.body.requestId).toBe(res.headers['x-request-id']);
  });

  it('honours a valid incoming X-Request-Id', async () => {
    const res = await request(app.getHttpServer())
      .get('/api/v1/nope')
      .set('X-Request-Id', 'waf-request-123456');
    expect(res.headers['x-request-id']).toBe('waf-request-123456');
    expect(res.body.requestId).toBe('waf-request-123456');
  });

  it('validates bodies with zod DTOs (400 VALIDATION_ERROR + details)', async () => {
    const res = await request(app.getHttpServer())
      .post('/api/v1/test/echo')
      .send({ name: 'x', age: 1.5 })
      .expect(400);
    expect(res.body.code).toBe('VALIDATION_ERROR');
    const paths = res.body.details.map((d: { path: string[] }) => d.path.join('.'));
    expect(paths).toEqual(expect.arrayContaining(['name', 'age']));
  });

  it('passes valid bodies through, stripping unknown keys', async () => {
    const res = await request(app.getHttpServer())
      .post('/api/v1/test/echo')
      .send({ name: 'alice', role: 'ADMIN' })
      .expect(201);
    expect(res.body).toEqual({ name: 'alice' });
  });

  it('rejects malformed JSON with the envelope', async () => {
    const res = await request(app.getHttpServer())
      .post('/api/v1/test/echo')
      .set('Content-Type', 'application/json')
      .send('{"name":')
      .expect(400);
    expect(res.body).toMatchObject({ statusCode: 400, code: 'VALIDATION_ERROR' });
  });

  it('rejects JSON bodies over 1 MB with 413', async () => {
    const res = await request(app.getHttpServer())
      .post('/api/v1/test/echo')
      .send({ name: 'x'.repeat(1_100_000) })
      .expect(413);
    expect(res.body.statusCode).toBe(413);
  });

  it('hides internal error messages (500)', async () => {
    const res = await request(app.getHttpServer()).get('/api/v1/test/boom').expect(500);
    expect(res.body).toMatchObject({ code: 'INTERNAL_ERROR', message: 'Internal server error' });
    expect(JSON.stringify(res.body)).not.toContain('secret internals');
  });

  it('forwards AppException codes and details', async () => {
    const res = await request(app.getHttpServer()).get('/api/v1/test/conflict').expect(409);
    expect(res.body).toMatchObject({ code: 'CONFLICT', details: { field: 'name' } });
  });

  it('does not advertise the framework', async () => {
    const res = await request(app.getHttpServer()).get('/api/v1/health');
    expect(res.headers['x-powered-by']).toBeUndefined();
  });
});
