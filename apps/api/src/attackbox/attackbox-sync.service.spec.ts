import { attackboxError, parseAttackboxJobId } from './attackbox-sync.service';

const ID = '3f1c2a9e-8b7d-4c6e-9f00-1234567890ab';

describe('parseAttackboxJobId', () => {
  it('parses start/stop job ids, with optional suffixes', () => {
    expect(parseAttackboxJobId(`abx-start-${ID}`)).toEqual({ kind: 'start', attackboxId: ID });
    expect(parseAttackboxJobId(`abx-stop-${ID}`)).toEqual({ kind: 'stop', attackboxId: ID });
    expect(parseAttackboxJobId(`abx-stop-${ID}-cleanup`)).toEqual({
      kind: 'stop',
      attackboxId: ID,
    });
  });

  it('ignores other jobs and malformed ids', () => {
    for (const id of [
      `start-${ID}`,
      `rpc-${ID}`,
      `abx-start-${ID}-9`,
      'abx-start-x',
      `abx-run-${ID}`,
      '',
    ])
      expect(parseAttackboxJobId(id)).toBeNull();
  });
});

describe('attackboxError', () => {
  it('keeps known codes and hides everything else', () => {
    expect(attackboxError('IMAGE_NOT_FOUND: flaghub/attackbox:latest')).toBe('IMAGE_NOT_FOUND');
    expect(attackboxError('CAPACITY')).toBe('CAPACITY');
    expect(attackboxError('connect ECONNREFUSED /var/run/docker.sock')).toBe('START_FAILED');
    expect(attackboxError(undefined)).toBe('START_FAILED');
  });
});
