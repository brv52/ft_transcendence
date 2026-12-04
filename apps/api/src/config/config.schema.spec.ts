import { ConfigError, loadConfig } from './config.schema';

describe('loadConfig', () => {
  it('applies defaults for an empty environment', () => {
    const c = loadConfig({});
    expect(c).toMatchObject({
      NODE_ENV: 'development',
      PORT: 3000,
      SECRETS_SOURCE: 'vault',
      INSTANCE_PORT_RANGE: { start: 40000, end: 40199 },
      INSTANCE_BLOCK_EGRESS: true,
      SEED_DEMO_DATA: false,
    });
  });

  it('coerces numbers and booleans from strings', () => {
    const c = loadConfig({
      PORT: '4000',
      SEED_DEMO_DATA: 'true',
      INSTANCE_BLOCK_EGRESS: '0',
      INSTANCE_CPUS: '1.5',
    });
    expect(c.PORT).toBe(4000);
    expect(c.SEED_DEMO_DATA).toBe(true);
    expect(c.INSTANCE_BLOCK_EGRESS).toBe(false);
    expect(c.INSTANCE_CPUS).toBe(1.5);
  });

  it.each(['yes', 'on', '1', 'TRUE'])('accepts %s as true', (v) => {
    expect(loadConfig({ SEED_DEMO_DATA: v }).SEED_DEMO_DATA).toBe(true);
  });

  it('treats empty strings as unset', () => {
    expect(loadConfig({ PORT: '', LOG_LEVEL: '' })).toMatchObject({
      PORT: 3000,
      LOG_LEVEL: 'info',
    });
  });

  it('rejects invalid values with readable issues', () => {
    expect(() => loadConfig({ PORT: '70000' })).toThrow(ConfigError);
    try {
      loadConfig({ PORT: 'abc', SEED_DEMO_DATA: 'maybe', LOG_LEVEL: 'loud' });
    } catch (e) {
      const err = e as ConfigError;
      expect(err.issues.join('\n')).toMatch(/PORT/);
      expect(err.issues.join('\n')).toMatch(/SEED_DEMO_DATA: Expected a boolean/);
      expect(err.issues.join('\n')).toMatch(/LOG_LEVEL/);
      expect(err.message).toMatch(/^Invalid configuration/);
    }
  });

  it.each(['40199-40000', '80-90', '40000', 'a-b', '40000-70000'])('rejects port range %s', (r) => {
    expect(() => loadConfig({ INSTANCE_PORT_RANGE: r })).toThrow(ConfigError);
  });

  it('validates memory format', () => {
    expect(loadConfig({ INSTANCE_MEMORY: '1g' }).INSTANCE_MEMORY).toBe('1g');
    expect(() => loadConfig({ INSTANCE_MEMORY: '256mb' })).toThrow(ConfigError);
  });

  it('requires default TTL ≤ max TTL', () => {
    expect(() => loadConfig({ INSTANCE_DEFAULT_TTL: '8000', INSTANCE_MAX_TTL: '7200' })).toThrow(
      /INSTANCE_DEFAULT_TTL/,
    );
  });

  it('forbids env secrets in production', () => {
    expect(() => loadConfig({ NODE_ENV: 'production', SECRETS_SOURCE: 'env' })).toThrow(
      /SECRETS_SOURCE/,
    );
    expect(loadConfig({ NODE_ENV: 'production' }).SECRETS_SOURCE).toBe('vault');
  });

  it('ignores unknown variables', () => {
    expect(() => loadConfig({ PATH: '/usr/bin', HOME: '/root' })).not.toThrow();
  });
});
