import { HealthService } from './health.service';

describe('HealthService', () => {
  it('is ok with no checks registered', async () => {
    await expect(new HealthService().readiness()).resolves.toEqual({ status: 'ok', checks: {} });
  });

  it('reports each check and fails overall when one fails', async () => {
    const h = new HealthService();
    h.register('db', async () => undefined);
    h.register('redis', async () => {
      throw new Error('ECONNREFUSED');
    });
    const r = await h.readiness();
    expect(r.status).toBe('error');
    expect(r.checks.db).toMatchObject({ status: 'ok' });
    expect(r.checks.redis).toMatchObject({ status: 'error', error: 'ECONNREFUSED' });
    expect(h.names()).toEqual(['db', 'redis']);
  });

  it('times out hanging checks', async () => {
    const h = new HealthService(20);
    h.register('vault', () => new Promise(() => undefined));
    const r = await h.readiness();
    expect(r.checks.vault).toMatchObject({ status: 'error', error: 'timed out after 20ms' });
  });

  it('stringifies non-Error rejections and lets re-registration replace a check', async () => {
    const h = new HealthService();
    h.register('x', () => Promise.reject('nope'));
    expect((await h.readiness()).checks.x?.error).toBe('nope');
    h.register('x', async () => undefined);
    expect((await h.readiness()).status).toBe('ok');
  });
});
