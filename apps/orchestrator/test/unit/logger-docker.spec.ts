import { Writable } from 'node:stream';
import { dockerOptions, instanceResourceName, parseBytes } from '../../src/docker-runtime';
import { createLogger, vaultLogger } from '../../src/logger';

describe('docker helpers', () => {
  it('parses memory sizes', () => {
    expect(parseBytes('256m')).toBe(256 * 1024 ** 2);
    expect(parseBytes('1G')).toBe(1024 ** 3);
    expect(parseBytes('512k')).toBe(512 * 1024);
    expect(() => parseBytes('1t')).toThrow(/Invalid memory size/);
  });

  it('maps DOCKER_HOST to dockerode options (proxy over tcp, or a socket)', () => {
    expect(dockerOptions('tcp://docker-proxy:2375')).toEqual({
      host: 'docker-proxy',
      port: 2375,
      protocol: 'http',
    });
    expect(dockerOptions('tcp://proxy')).toEqual({ host: 'proxy', port: 2375, protocol: 'http' });
    expect(dockerOptions('unix:///var/run/docker.sock')).toEqual({
      socketPath: '/var/run/docker.sock',
    });
    expect(dockerOptions('/var/run/docker.sock')).toEqual({ socketPath: '/var/run/docker.sock' });
  });

  it('names per-instance resources predictably', () => {
    expect(instanceResourceName('abc')).toBe('fh-inst-abc');
  });
});

describe('logger', () => {
  it('redacts job env (flags) and passwords', () => {
    const lines: string[] = [];
    const sink = new Writable({ write: (c, _e, cb) => (lines.push(String(c)), cb()) });
    const logger = createLogger('info', sink);
    logger.info({ data: { env: { FLAG: 'FLAG{leak}' } }, password: 'pw' }, 'job');
    logger.info({ job: { data: { env: { FLAG: 'FLAG{leak2}' } } } }, 'job2');
    const out = lines.join('');
    expect(out).toContain('[redacted]');
    expect(out).not.toMatch(/FLAG\{leak2?\}|"pw"/);
    expect(JSON.parse(lines[0]!)).toMatchObject({ service: 'orchestrator', msg: 'job' });
    const base = createLogger('silent');
    const v = vaultLogger(base);
    expect(() => (v.log('a'), v.warn('b'), v.error('c'))).not.toThrow();
  });
});
