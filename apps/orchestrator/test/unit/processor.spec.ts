import type { InstanceService } from '../../src/instances';
import { createProcessor } from '../../src/processor';
import { ID_A, startJob } from './fakes';

const svc = () => ({
  start: jest.fn().mockResolvedValue('started'),
  stop: jest.fn().mockResolvedValue('stopped'),
});

describe('processor', () => {
  it('dispatches valid start and stop jobs', async () => {
    const s = svc();
    const p = createProcessor(s as unknown as InstanceService);
    await expect(p({ data: startJob() })).resolves.toBe('started');
    await expect(p({ data: { kind: 'stop', instanceId: ID_A, reason: 'user' } })).resolves.toBe(
      'stopped',
    );
    expect(s.stop).toHaveBeenCalledWith(ID_A);
  });

  it('rejects malformed or tampered payloads before touching Docker', async () => {
    const s = svc();
    const p = createProcessor(s as unknown as InstanceService);
    await expect(p({ data: { ...startJob(), image: 'alpine:latest' } })).rejects.toThrow(
      /^INVALID_JOB: image/,
    );
    await expect(p({ data: { kind: 'nuke' } })).rejects.toThrow(/INVALID_JOB/);
    await expect(p({ data: null })).rejects.toThrow(/INVALID_JOB: \(root\)/);
    expect(s.start).not.toHaveBeenCalled();
  });
});
