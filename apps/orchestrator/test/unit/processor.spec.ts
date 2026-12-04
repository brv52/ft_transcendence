import type { AttackboxService } from '../../src/attackboxes';
import type { InstanceService } from '../../src/instances';
import { createProcessor } from '../../src/processor';
import { BOX, FakeRuntime, ID_A, startJob, TEAM } from './fakes';

function setup() {
  const instances = {
    start: jest.fn().mockResolvedValue('started'),
    stop: jest.fn().mockResolvedValue('stopped'),
  };
  const attackboxes = {
    start: jest.fn().mockResolvedValue('abx-started'),
    stop: jest.fn().mockResolvedValue('abx-stopped'),
  };
  const runtime = new FakeRuntime();
  runtime.images = new Set([
    'flaghub/chal-a:latest',
    'flaghub/chal-b:1',
    'flaghub/attackbox:latest',
    'alpine:3',
  ]);
  const p = createProcessor({
    instances: instances as unknown as InstanceService,
    attackboxes: attackboxes as unknown as AttackboxService,
    runtime,
  });
  return { p, instances, attackboxes };
}

describe('processor', () => {
  it('dispatches start, stop and attackbox jobs', async () => {
    const { p, instances, attackboxes } = setup();
    await expect(p({ data: startJob() })).resolves.toBe('started');
    await expect(p({ data: { kind: 'stop', instanceId: ID_A, reason: 'user' } })).resolves.toBe(
      'stopped',
    );
    expect(instances.stop).toHaveBeenCalledWith(ID_A);
    const abx = {
      kind: 'attackbox:start',
      attackboxId: BOX,
      teamId: TEAM,
      expiresAt: '2026-12-04T12:00:00.000Z',
    };
    await expect(p({ data: abx })).resolves.toBe('abx-started');
    expect(attackboxes.start).toHaveBeenCalledWith(abx);
    await expect(
      p({ data: { kind: 'attackbox:stop', attackboxId: BOX, teamId: TEAM, reason: 'idle' } }),
    ).resolves.toBe('abx-stopped');
    expect(attackboxes.stop).toHaveBeenCalledWith(BOX);
  });

  it('answers inspect and images RPCs (challenge images only)', async () => {
    const { p } = setup();
    await expect(
      p({
        data: { kind: 'inspect', images: ['flaghub/chal-a:latest', 'flaghub/chal-zzz:latest'] },
      }),
    ).resolves.toEqual({
      ok: true,
      kind: 'inspect',
      images: { 'flaghub/chal-a:latest': true, 'flaghub/chal-zzz:latest': false },
    });
    await expect(p({ data: { kind: 'images' } })).resolves.toEqual({
      ok: true,
      kind: 'images',
      images: ['flaghub/chal-a:latest', 'flaghub/chal-b:1'],
    });
  });

  it('rejects malformed or tampered payloads before touching Docker', async () => {
    const { p, instances } = setup();
    const job = startJob();
    await expect(p({ data: { ...job, image: 'alpine:latest' } })).rejects.toThrow(/^INVALID_JOB/);
    const evil = {
      ...job,
      deploy: { ...job.deploy, hosts: [{ ...job.deploy.hosts[0]!, image: 'alpine:3' }] },
    };
    await expect(p({ data: evil })).rejects.toThrow(/INVALID_JOB: deploy\.hosts\.0\.image/);
    await expect(
      p({ data: { ...job, deploy: { ...job.deploy, kind: 'none', hosts: [] } } }),
    ).rejects.toThrow(/INVALID_JOB/);
    await expect(p({ data: { kind: 'inspect', images: ['alpine:3'] } })).rejects.toThrow(
      /INVALID_JOB/,
    );
    await expect(p({ data: { kind: 'nuke' } })).rejects.toThrow(/INVALID_JOB/);
    await expect(p({ data: null })).rejects.toThrow(/INVALID_JOB: \(root\)/);
    expect(instances.start).not.toHaveBeenCalled();
  });
});
