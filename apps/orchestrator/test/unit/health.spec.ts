import type { AddressInfo } from 'node:net';
import { createHealthServer, type HealthCheck } from '../../src/health';

async function call(
  checks: Record<string, HealthCheck>,
  path = '/healthz',
  method = 'GET',
  timeoutMs = 3000,
) {
  const server = createHealthServer(checks, timeoutMs);
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const { port } = server.address() as AddressInfo;
  try {
    const res = await fetch(`http://127.0.0.1:${port}${path}`, { method });
    return { status: res.status, body: res.status === 404 ? null : await res.json() };
  } finally {
    server.close();
  }
}

describe('health server', () => {
  it('200 when every dependency is up', async () => {
    expect(await call({ redis: async () => {}, docker: async () => {} })).toEqual({
      status: 200,
      body: { status: 'ok', checks: { redis: 'up', docker: 'up' } },
    });
  });

  it('503 with per-check status when one fails or hangs', async () => {
    const res = await call(
      {
        redis: async () => {},
        docker: () => Promise.reject(new Error('down')),
        worker: () => new Promise(() => {}),
      },
      '/healthz',
      'GET',
      50,
    );
    expect(res).toEqual({
      status: 503,
      body: { status: 'error', checks: { redis: 'up', docker: 'down', worker: 'down' } },
    });
  });

  it('404 for anything else', async () => {
    expect((await call({}, '/')).status).toBe(404);
    expect((await call({}, '/healthz', 'POST')).status).toBe(404);
  });
});
