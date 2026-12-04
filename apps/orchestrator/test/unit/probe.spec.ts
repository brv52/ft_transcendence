import { createServer, type AddressInfo } from 'node:net';
import { waitForPort } from '../../src/probe';

describe('waitForPort', () => {
  it('resolves true once something listens, even if it starts late', async () => {
    const server = createServer((s) => s.end());
    const port = await new Promise<number>((r) => {
      const probe = createServer().listen(0, '127.0.0.1', () => {
        const p = (probe.address() as AddressInfo).port;
        probe.close(() => r(p));
      });
    });
    setTimeout(() => server.listen(port, '127.0.0.1'), 300);
    try {
      expect(await waitForPort('127.0.0.1', port, 5000, 50)).toBe(true);
    } finally {
      server.close();
    }
  });

  it('resolves false after the deadline when nothing listens', async () => {
    const started = Date.now();
    expect(await waitForPort('127.0.0.1', 1, 400, 50)).toBe(false);
    expect(Date.now() - started).toBeLessThan(3000);
  });
});
