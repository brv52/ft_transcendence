import type { OpenAPIObject } from '@nestjs/swagger';
import { createTestApp, type TestApp } from '../helpers/app';
import { login, seedUser } from '../helpers/users';

const METHODS = ['get', 'post', 'put', 'patch', 'delete'] as const;

describe('Swagger (e2e)', () => {
  describe('development', () => {
    let t: TestApp;
    let doc: OpenAPIObject;

    beforeAll(async () => {
      t = await createTestApp({}, { swagger: {} });
      doc = (await t.http().get('/api/docs-json').expect(200)).body as OpenAPIObject;
    });
    afterAll(() => t.close());

    it('serves the UI and the JSON without authentication', async () => {
      const ui = await t.http().get('/api/docs/').expect(200);
      expect(ui.text).toContain('swagger-ui');
      expect(doc.openapi).toMatch(/^3\./);
      expect(doc.info.title).toContain('API');
    });

    it('documents every registered route', () => {
      const router = t.app.getHttpAdapter().getInstance()._router;
      const routes: string[] = router.stack
        .filter((l: { route?: unknown }) => l.route)
        .flatMap((l: { route: { path: string; methods: Record<string, boolean> } }) =>
          Object.keys(l.route.methods).map(
            (m) => `${m} ${l.route.path.replace(/:(\w+)/g, '{$1}')}`,
          ),
        )
        .filter((r: string) => r.includes('/api/v1/') && !r.includes('*')); // skip Nest's 404 catch-all
      const documented = Object.entries(doc.paths).flatMap(([path, item]) =>
        METHODS.filter((m) => (item as Record<string, unknown>)[m]).map((m) => `${m} ${path}`),
      );
      expect(routes.length).toBeGreaterThanOrEqual(15); // 2 health + 13 auth so far
      for (const r of routes) expect(documented).toContain(r);
    });

    it('derives request bodies from the shared zod schemas', () => {
      const body = doc.paths['/api/v1/auth/register']?.post?.requestBody as {
        content: Record<string, { schema: { $ref?: string } }>;
      };
      const ref = body.content['application/json']!.schema.$ref!.split('/').pop()!;
      const schema = doc.components!.schemas![ref] as {
        properties: Record<string, unknown>;
        required: string[];
      };
      expect(Object.keys(schema.properties)).toEqual(
        expect.arrayContaining(['email', 'username', 'password', 'acceptTerms']),
      );
      expect(schema.required).toEqual(expect.arrayContaining(['email', 'password']));
    });

    it('marks protected operations with bearer auth and tags every operation', () => {
      expect(doc.components?.securitySchemes?.bearer).toBeDefined();
      expect(doc.paths['/api/v1/auth/me']?.get?.security).toEqual([{ bearer: [] }]);
      for (const item of Object.values(doc.paths)) {
        for (const m of METHODS) {
          const op = (item as Record<string, { tags?: string[] } | undefined>)[m];
          if (op) expect(op.tags?.length).toBeGreaterThan(0);
        }
      }
    });
  });

  describe('production', () => {
    let t: TestApp;

    beforeAll(async () => {
      t = await createTestApp({}, { swagger: { NODE_ENV: 'production' } });
    });
    beforeEach(() => t.reset());
    afterAll(() => t.close());

    it('requires a bearer token (401 with the standard envelope)', async () => {
      const res = await t.http().get('/api/docs-json').expect(401);
      expect(res.body).toMatchObject({ statusCode: 401, code: 'UNAUTHORIZED' });
      await t.http().get('/api/docs/').expect(401);
      await t.http().get('/api/docs-json').set('Authorization', 'Bearer junk').expect(401);
    });

    it('forbids non-admins and allows admins', async () => {
      await seedUser(t, 'player');
      await seedUser(t, 'root', { role: 'ADMIN' });
      const p = await login(t, 'player');
      const a = await login(t, 'root');
      await t
        .http()
        .get('/api/docs-json')
        .set('Authorization', `Bearer ${p.accessToken}`)
        .expect(403);
      const res = await t
        .http()
        .get('/api/docs-json')
        .set('Authorization', `Bearer ${a.accessToken}`)
        .expect(200);
      expect(res.body.paths).toHaveProperty(['/api/v1/auth/login']);
    });

    it('rejects an admin token whose session was revoked', async () => {
      const admin = await seedUser(t, 'root', { role: 'ADMIN' });
      const a = await login(t, 'root');
      await t.prisma.user.update({
        where: { id: admin.id },
        data: { sessionVersion: { increment: 1 } },
      });
      await t.redis.del(`sv:${admin.id}`);
      await t
        .http()
        .get('/api/docs-json')
        .set('Authorization', `Bearer ${a.accessToken}`)
        .expect(401);
    });
  });
});
