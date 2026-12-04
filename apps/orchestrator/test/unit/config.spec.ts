import { ConfigError, loadConfig, portsOf } from '../../src/config';

describe('config', () => {
  it('has production-safe defaults', () => {
    const c = loadConfig({});
    expect(c).toMatchObject({
      SECRETS_SOURCE: 'vault',
      DOCKER_HOST: 'tcp://docker-proxy:2375',
      INSTANCE_PORT_RANGE: [40000, 40199],
      INSTANCE_BLOCK_EGRESS: true,
      REAPER_INTERVAL_MS: 30_000,
      PROBE_HOST: 'host.docker.internal',
    });
  });

  it('parses booleans, numbers and the port range', () => {
    const c = loadConfig({
      INSTANCE_BLOCK_EGRESS: 'false',
      REDIS_PORT: '7000',
      INSTANCE_PORT_RANGE: '41000-41002',
      NODE_ENV: 'test',
      SECRETS_SOURCE: 'env',
    });
    expect(c.INSTANCE_BLOCK_EGRESS).toBe(false);
    expect(c.REDIS_PORT).toBe(7000);
    expect(portsOf(c.INSTANCE_PORT_RANGE)).toEqual([41000, 41001, 41002]);
  });

  it('rejects bad ranges and env secrets in production, listing every issue', () => {
    for (const r of ['80-90', '50000-40000', '40000-70000', 'abc'])
      expect(() => loadConfig({ INSTANCE_PORT_RANGE: r })).toThrow(ConfigError);
    // field errors are all listed together
    try {
      loadConfig({ REDIS_PORT: 'x', INSTANCE_PORT_RANGE: 'abc' });
      throw new Error('expected failure');
    } catch (err) {
      expect(err).toBeInstanceOf(ConfigError);
      const issues = (err as ConfigError).issues.join('\n');
      expect(issues).toMatch(/REDIS_PORT/);
      expect(issues).toMatch(/INSTANCE_PORT_RANGE/);
    }
    // env-sourced secrets are refused in production
    expect(() => loadConfig({ NODE_ENV: 'production', SECRETS_SOURCE: 'env' })).toThrow(
      /SECRETS_SOURCE: Must be "vault"/,
    );
  });
});
