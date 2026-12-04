import { connect } from 'node:net';

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function tryConnect(host: string, port: number, timeoutMs: number): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = connect({ host, port });
    const done = (ok: boolean) => {
      socket.removeAllListeners();
      socket.destroy();
      resolve(ok);
    };
    socket.setTimeout(timeoutMs, () => done(false));
    socket.once('connect', () => done(true));
    socket.once('error', () => done(false));
  });
}

/**
 * Readiness probe: retries a TCP connect until the instance accepts connections or the deadline
 * passes. A TCP accept is enough for both HTTP and TCP challenges.
 */
export async function waitForPort(
  host: string,
  port: number,
  timeoutMs: number,
  intervalMs = 250,
  now: () => number = Date.now,
): Promise<boolean> {
  const deadline = now() + timeoutMs;
  while (now() < deadline) {
    if (await tryConnect(host, port, Math.min(1000, Math.max(1, deadline - now())))) return true;
    await sleep(intervalMs);
  }
  return false;
}
