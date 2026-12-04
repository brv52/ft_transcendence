import { connect } from 'node:net';

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** How long an accepted connection must survive (or send something) to count as ready. */
export const SETTLE_MS = 300;

/**
 * One probe. A published port is answered by Docker's userland proxy even when nothing listens
 * inside the container: the proxy accepts, then closes as soon as its backend refuses. So an
 * accept alone proves nothing. Ready = the peer sent data, or kept the connection open for
 * `settleMs` (servers that wait for the client, like HTTP). Closed without a byte = not ready.
 */
export function probeOnce(
  host: string,
  port: number,
  timeoutMs: number,
  settleMs = SETTLE_MS,
): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = connect({ host, port });
    let settle: NodeJS.Timeout | undefined;
    const done = (ok: boolean) => {
      clearTimeout(settle);
      socket.removeAllListeners();
      socket.destroy();
      resolve(ok);
    };
    socket.setTimeout(timeoutMs, () => done(false));
    socket.once('error', () => done(false));
    socket.once('connect', () => {
      socket.setTimeout(0);
      socket.once('data', () => done(true));
      socket.once('end', () => done(false));
      socket.once('close', () => done(false));
      settle = setTimeout(() => done(true), settleMs);
    });
  });
}

/** Readiness probe: retries until the port answers (see probeOnce) or the deadline passes. */
export async function waitForPort(
  host: string,
  port: number,
  timeoutMs: number,
  intervalMs = 250,
  now: () => number = Date.now,
): Promise<boolean> {
  const deadline = now() + timeoutMs;
  while (now() < deadline) {
    if (await probeOnce(host, port, Math.min(1000, Math.max(1, deadline - now())))) return true;
    await sleep(intervalMs);
  }
  return false;
}
