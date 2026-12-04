import { describe, expect, it } from 'vitest';
import {
  ATTACKBOX_KEYS,
  attackboxJobId,
  AttackboxStartJob,
  AttackboxTarget,
  CHECKER_TEAM_ID,
  CheckJob,
  checkJobId,
  decodeAttackboxState,
  deployFromLegacy,
  encodeAttackboxState,
  instanceContainerName,
  instanceNetworkName,
  normalizeDeploy,
  TerminalTicketClaims,
  decodeInstanceState,
  encodeInstanceState,
  InstanceExpiredEvent,
  InstanceJob,
  INSTANCE_KEYS,
  instanceJobId,
  StartJob,
  StopJob,
} from '../src';

const id = '0b6f6c1e-9a52-4b8e-9d65-4f3f0f1c2a11';
const teamId = '1b6f6c1e-9a52-4b8e-9d65-4f3f0f1c2a11';
const deploy = deployFromLegacy({
  instanceType: 'HTTP',
  imageName: 'flaghub/chal-web-sqli-login:latest',
  internalPort: 5000,
});
const start = {
  kind: 'start',
  instanceId: id,
  teamId,
  slug: 'web-sqli-login',
  deploy,
  env: { FLAG: 'FLAG{x}' },
  expiresAt: '2026-12-04T12:00:00.000Z',
  limits: { memory: '256m', cpus: 0.5, pids: 128 },
};
const withImage = (image: string) => ({
  ...start,
  deploy: { ...deploy, hosts: [{ ...deploy.hosts[0]!, image }] },
});

describe('instances queue contract', () => {
  it('accepts valid start/stop jobs and discriminates on kind', () => {
    expect(StartJob.parse(start).deploy.hosts[0]!.readonlyRootfs).toBe(false);
    expect(InstanceJob.parse(start).kind).toBe('start');
    expect(InstanceJob.parse({ kind: 'images' }).kind).toBe('images');
    expect(InstanceJob.parse({ kind: 'inspect', images: ['flaghub/chal-a-b:latest'] }).kind).toBe(
      'inspect',
    );
    expect(InstanceJob.parse({ kind: 'stop', instanceId: id, reason: 'user' }).kind).toBe('stop');
  });

  it('rejects images outside the challenge namespace (no arbitrary image pulls)', () => {
    for (const image of [
      'alpine:latest',
      'flaghub/api:local',
      'evil.io/flaghub/chal-x:1',
      'flaghub/chal-X:latest',
    ])
      expect(StartJob.safeParse(withImage(image)).success).toBe(false);
    expect(StartJob.safeParse(withImage('flaghub/chal-lab-x-web:latest')).success).toBe(true);
    expect(InstanceJob.safeParse({ kind: 'inspect', images: ['alpine:latest'] }).success).toBe(
      false,
    );
  });

  it('refuses a start job without a deployment', () => {
    expect(
      StartJob.safeParse({ ...start, deploy: deployFromLegacy({ instanceType: 'NONE' }) }).success,
    ).toBe(false);
    expect(StartJob.safeParse({ ...start, teamId: 'x' }).success).toBe(false);
  });

  it('rejects unsafe env names, bad limits, unknown keys and non-uuid ids', () => {
    expect(StartJob.safeParse({ ...start, env: { 'LD_PRELOAD=x;': 'y' } }).success).toBe(false);
    expect(StartJob.safeParse({ ...start, env: { lower: 'y' } }).success).toBe(false);
    expect(
      StartJob.safeParse({ ...start, limits: { ...start.limits, memory: '1tb' } }).success,
    ).toBe(false);
    expect(StartJob.safeParse({ ...start, limits: { ...start.limits, pids: 1 } }).success).toBe(
      false,
    );
    expect(StartJob.safeParse({ ...start, privileged: true }).success).toBe(false);
    expect(StopJob.safeParse({ kind: 'stop', instanceId: 'nope', reason: 'user' }).success).toBe(
      false,
    );
    expect(StopJob.safeParse({ kind: 'stop', instanceId: id, reason: 'bored' }).success).toBe(
      false,
    );
  });

  it('validates expiry events and builds stable keys/job ids (no ":" — BullMQ forbids it in ids)', () => {
    expect(InstanceExpiredEvent.safeParse({ instanceId: id, reason: 'orphan' }).success).toBe(true);
    expect(InstanceExpiredEvent.safeParse({ instanceId: id, reason: 'nope' }).success).toBe(false);
    expect(INSTANCE_KEYS.port(40001)).toBe('port:40001');
    expect(instanceJobId('start', id)).toBe(`start-${id}`);
    expect(instanceJobId('stop', id)).not.toContain(':');
  });

  it('round-trips the state hash entry and tolerates garbage', () => {
    const at = new Date('2026-12-04T12:00:00.000Z');
    expect(decodeInstanceState(encodeInstanceState('RUNNING', at))).toEqual({
      s: 'RUNNING',
      e: at.getTime(),
    });
    for (const bad of [
      null,
      undefined,
      '',
      '{',
      '{"s":"STOPPED","e":1}',
      '{"s":"RUNNING","e":-1}',
      '"x"',
    ])
      expect(decodeInstanceState(bad)).toBeNull();
  });
});

describe('attackbox and checker contracts', () => {
  const abx = '2b6f6c1e-9a52-4b8e-9d65-4f3f0f1c2a11';

  it('validates attackbox jobs and builds BullMQ-safe ids', () => {
    expect(
      AttackboxStartJob.safeParse({
        kind: 'attackbox:start',
        attackboxId: abx,
        teamId,
        expiresAt: '2026-12-04T12:00:00.000Z',
      }).success,
    ).toBe(true);
    expect(
      InstanceJob.safeParse({ kind: 'attackbox:stop', attackboxId: abx, teamId, reason: 'idle' })
        .success,
    ).toBe(true);
    expect(
      InstanceJob.safeParse({ kind: 'attackbox:stop', attackboxId: abx, teamId, reason: 'x' })
        .success,
    ).toBe(false);
    expect(attackboxJobId('start', abx)).toBe(`abx-start-${abx}`);
    expect(checkJobId(abx)).not.toContain(':');
    expect(ATTACKBOX_KEYS.target(abx)).toBe(`attackbox:${abx}`);
    expect(instanceNetworkName(id, 'dmz')).toBe(`fh-${id}-dmz`);
    expect(instanceContainerName(id, 'web')).toBe(`fh-${id}-web`);
  });

  it('round-trips the attackbox state entry and tolerates garbage', () => {
    const at = new Date('2026-12-04T12:00:00.000Z');
    expect(decodeAttackboxState(encodeAttackboxState('RUNNING', at, teamId))).toEqual({
      s: 'RUNNING',
      e: at.getTime(),
      t: teamId,
    });
    for (const bad of [null, '', 'nope', '{"s":"RUNNING"}', '{"s":"X","e":1,"t":"x"}'])
      expect(decodeAttackboxState(bad)).toBeNull();
  });

  it('accepts only well-formed gateway targets and ticket claims', () => {
    const target = {
      teamId,
      ip: '172.20.0.3',
      port: 7681,
      user: 'hacker',
      password: 'x'.repeat(24),
    };
    expect(AttackboxTarget.safeParse(target).success).toBe(true);
    expect(AttackboxTarget.safeParse({ ...target, ip: 'api' }).success).toBe(false);
    expect(AttackboxTarget.safeParse({ ...target, password: 'short' }).success).toBe(false);
    expect(
      TerminalTicketClaims.safeParse({ sub: teamId, tid: teamId, abx, sid: 'a'.repeat(32) })
        .success,
    ).toBe(true);
    expect(
      TerminalTicketClaims.safeParse({ sub: teamId, tid: teamId, abx, sid: 'short' }).success,
    ).toBe(false);
  });

  it('validates check jobs (deployment required, bounded solver)', () => {
    const check = {
      kind: 'check',
      checkId: abx,
      challengeId: id,
      slug: 'machine-lighthouse',
      deploy,
      env: { FLAG_USER: 'u' },
      expected: { user: 'u' },
      solver: Buffer.from('print(1)').toString('base64'),
      timeoutSec: 300,
    };
    expect(CheckJob.safeParse(check).success).toBe(true);
    expect(CheckJob.safeParse({ ...check, solver: 'A'.repeat(200_000) }).success).toBe(false);
    expect(
      CheckJob.safeParse({ ...check, deploy: normalizeDeploy({ kind: 'none' }) }).success,
    ).toBe(false);
    // The checker team id must pass the same uuid validation as real teams.
    expect(StartJob.safeParse({ ...start, teamId: CHECKER_TEAM_ID }).success).toBe(true);
  });
});
