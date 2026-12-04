import { PeriodicTask } from '../../src/scheduler';
import { silentLogger } from './fakes';

describe('PeriodicTask', () => {
  it('never overlaps itself and keeps running after a failure', async () => {
    let active = 0;
    let maxActive = 0;
    let calls = 0;
    let release!: () => void;
    const task = new PeriodicTask(
      't',
      1000,
      async () => {
        calls += 1;
        active += 1;
        maxActive = Math.max(maxActive, active);
        await new Promise<void>((r) => (release = r));
        active -= 1;
        if (calls === 1) throw new Error('first run fails');
      },
      silentLogger,
    );
    const first = task.tick();
    const skipped = task.tick(); // in progress → skipped
    release();
    await Promise.all([first, skipped]);
    expect(calls).toBe(1);
    const second = task.tick();
    release();
    await second;
    expect(calls).toBe(2);
    expect(maxActive).toBe(1);
  });

  it('runs on its interval and stops cleanly', async () => {
    jest.useFakeTimers();
    const fn = jest.fn().mockResolvedValue(undefined);
    const task = new PeriodicTask('t', 1000, fn, silentLogger);
    task.start();
    task.start(); // idempotent
    await jest.advanceTimersByTimeAsync(3000);
    expect(fn).toHaveBeenCalledTimes(3);
    await task.stop();
    await jest.advanceTimersByTimeAsync(3000);
    expect(fn).toHaveBeenCalledTimes(3);
    jest.useRealTimers();
  });
});
