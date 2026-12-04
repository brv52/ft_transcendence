import type { Logger } from './logger';

/**
 * Runs `task` every `intervalMs`, never overlapping itself (a slow Docker daemon must not stack
 * runs). Failures are logged and the next tick still happens.
 */
export class PeriodicTask {
  private timer: NodeJS.Timeout | null = null;
  private running: Promise<void> | null = null;

  constructor(
    private readonly name: string,
    private readonly intervalMs: number,
    private readonly task: () => Promise<unknown>,
    private readonly logger: Logger,
  ) {}

  start(): void {
    if (this.timer) return;
    this.timer = setInterval(() => void this.tick(), this.intervalMs);
    this.timer.unref();
  }

  /** Runs once now (skipped if a run is already in progress). */
  async tick(): Promise<void> {
    if (this.running) return;
    this.running = (async () => {
      try {
        await this.task();
      } catch (err) {
        this.logger.error({ task: this.name, err: String(err) }, 'Periodic task failed');
      } finally {
        this.running = null;
      }
    })();
    await this.running;
  }

  /** Stops scheduling and waits for an in-flight run. */
  async stop(): Promise<void> {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    await this.running;
  }
}
