import { type AddressInfo, createServer, type Server, type Socket } from 'node:net';
import { probeOnce, waitForPort } from '../../src/probe';

const freePort = () =>
  new Promise<number>((r) => {
    const probe = createServer().listen(0, '127.0.0.1', () => {
      const p = (probe.address() as AddressInfo).port;
      probe.close(() => r(p));
    });
  });
const listen = (server: Server, port = 0) =>
  new Promise<number>((r) =>
    server.listen(port, '127.0.0.1', () => r((server.address() as AddressInfo).port)),
  );

describe('waitForPort', () => {
  it('resolves true once something answers, even if it starts late', async () => {
    const server = createServer((s) => s.end('banner\n'));
    const port = await freePort();
    setTimeout(() => void listen(server, port), 300);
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

describe('probeOnce', () => {
  it('a silent server that keeps the connection open (HTTP) is ready after the settle window', async () => {
    const sockets: Socket[] = [];
    const server = createServer((s) => void sockets.push(s));
    const port = await listen(server);
    try {
      expect(await probeOnce('127.0.0.1', port, 1000, 50)).toBe(true);
    } finally {
      sockets.forEach((s) => s.destroy());
      server.close();
    }
  });

  it('accept-then-close without a byte (Docker proxy with a dead backend) is not ready', async () => {
    const server = createServer((s) => s.destroy());
    const port = await listen(server);
    try {
      expect(await probeOnce('127.0.0.1', port, 1000, 500)).toBe(false);
      expect(await waitForPort('127.0.0.1', port, 600, 50)).toBe(false);
    } finally {
      server.close();
    }
  });
});
