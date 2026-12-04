import { describe, expect, it } from 'vitest';
import {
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
const start = {
  kind: 'start',
  instanceId: id,
  image: 'flaghub/chal-web-sqli-login:latest',
  internalPort: 5000,
  protocol: 'HTTP',
  env: { FLAG: 'FLAG{x}' },
  expiresAt: '2026-12-04T12:00:00.000Z',
  limits: { memory: '256m', cpus: 0.5, pids: 128 },
};

describe('instances queue contract', () => {
  it('accepts valid start/stop jobs and discriminates on kind', () => {
    expect(StartJob.parse(start).readonlyRootfs).toBe(false);
    expect(InstanceJob.parse(start).kind).toBe('start');
    expect(InstanceJob.parse({ kind: 'stop', instanceId: id, reason: 'user' }).kind).toBe('stop');
  });

  it('rejects images outside the challenge namespace (no arbitrary image pulls)', () => {
    for (const image of [
      'alpine:latest',
      'flaghub/api:local',
      'evil.io/flaghub/chal-x:1',
      'flaghub/chal-X:latest',
    ])
      expect(StartJob.safeParse({ ...start, image }).success).toBe(false);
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
