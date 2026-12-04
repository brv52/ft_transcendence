import { createServer, type Server } from 'node:http';

export type HealthCheck = () => Promise<void>;

/** GET /healthz → 200 when every dependency answers, 503 otherwise (per-check status in the body). */
export function createHealthServer(checks: Record<string, HealthCheck>, timeoutMs = 3000): Server {
  return createServer((req, res) => {
    if (req.method !== 'GET' || req.url !== '/healthz') {
      res.writeHead(404).end();
      return;
    }
    void (async () => {
      const results: Record<string, 'up' | 'down'> = {};
      await Promise.all(
        Object.entries(checks).map(async ([name, check]) => {
          try {
            await Promise.race([
              check(),
              new Promise((_, reject) =>
                setTimeout(() => reject(new Error('timeout')), timeoutMs).unref(),
              ),
            ]);
            results[name] = 'up';
          } catch {
            results[name] = 'down';
          }
        }),
      );
      const ok = Object.values(results).every((s) => s === 'up');
      res.writeHead(ok ? 200 : 503, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ status: ok ? 'ok' : 'error', checks: results }));
    })();
  });
}
