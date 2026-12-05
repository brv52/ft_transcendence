import { VaultClient, VaultSession } from '@flaghub/vault';
import { ConfigError, loadConfig } from '../src/config';
import { loadSecrets } from '../src/secrets';

const log = { log: () => undefined, warn: () => undefined, error: () => undefined };

describe('config', () => {
  it('has production defaults', () => {
    expect(loadConfig({})).toMatchObject({
      PORT: 8080,
      SECRETS_SOURCE: 'vault',
      PUBLIC_ORIGIN: ['https://localhost:8443'],
      TERMINAL_MAX_SESSIONS_PER_BOX: 4,
      TERMINAL_COOKIE_TTL_SEC: 900,
    });
  });
  it('parses PUBLIC_ORIGIN as a comma-separated allow-list', () => {
    expect(
      loadConfig({ PUBLIC_ORIGIN: 'https://10.0.0.5:8443, https://localhost:8443' }).PUBLIC_ORIGIN,
    ).toEqual(['https://10.0.0.5:8443', 'https://localhost:8443']);
  });
  it('validates the origin, env secrets and limits', () => {
    for (const bad of [
      { PUBLIC_ORIGIN: 'https://host/path' },
      { PUBLIC_ORIGIN: 'https://ok:8443,https://bad/path' },
      { PUBLIC_ORIGIN: 'nope' },
      { NODE_ENV: 'production', SECRETS_SOURCE: 'env', TERMINAL_TICKET_SECRET: 'x'.repeat(40) },
      { SECRETS_SOURCE: 'env', TERMINAL_TICKET_SECRET: 'short' },
      { TERMINAL_MAX_SESSIONS_PER_BOX: '0' },
    ])
      expect(() => loadConfig(bad)).toThrow(ConfigError);
    expect(
      loadConfig({
        NODE_ENV: 'test',
        SECRETS_SOURCE: 'env',
        TERMINAL_TICKET_SECRET: 'x'.repeat(40),
      }).SECRETS_SOURCE,
    ).toBe('env');
  });
});

describe('loadSecrets', () => {
  const env = loadConfig({
    NODE_ENV: 'test',
    SECRETS_SOURCE: 'env',
    TERMINAL_TICKET_SECRET: 't'.repeat(40),
    REDIS_PASSWORD: 'r',
  });

  it('env mode reads the config', async () => {
    await expect(loadSecrets(env, log)).resolves.toEqual({
      secrets: { redisPassword: 'r', ticketSecret: 't'.repeat(40) },
      session: null,
    });
  });

  describe('vault mode', () => {
    const vault = loadConfig({});
    const client = (data: Record<string, Record<string, string>>) => {
      const c = new VaultClient(async () => ({ status: 200, body: {} }));
      jest.spyOn(c, 'kvGet').mockImplementation(async (p) => data[p] ?? {});
      return c;
    };
    beforeEach(() => {
      jest
        .spyOn(VaultSession.prototype, 'start')
        .mockResolvedValue({ token: 't', leaseDurationSec: 3600 } as never);
      jest.spyOn(VaultSession.prototype, 'stop').mockReturnValue(undefined);
      jest.spyOn(VaultSession.prototype, 'withRetry').mockImplementation((fn) => fn());
    });
    afterEach(() => jest.restoreAllMocks());

    it('reads redis and terminal secrets with its AppRole', async () => {
      const c = client({
        'flaghub/redis': { password: 'rp' },
        'flaghub/terminal': { ticket_secret: 'k'.repeat(64) },
      });
      const res = await loadSecrets(vault, log, () => c);
      expect(res.secrets).toEqual({ redisPassword: 'rp', ticketSecret: 'k'.repeat(64) });
      expect(res.session).toBeInstanceOf(VaultSession);
    });

    it('fails (and stops the session) on missing or weak secrets', async () => {
      await expect(
        loadSecrets(vault, log, () =>
          client({ 'flaghub/terminal': { ticket_secret: 'k'.repeat(64) } }),
        ),
      ).rejects.toThrow('flaghub/redis.password');
      await expect(
        loadSecrets(vault, log, () =>
          client({
            'flaghub/redis': { password: 'rp' },
            'flaghub/terminal': { ticket_secret: 'x' },
          }),
        ),
      ).rejects.toThrow('ticket_secret');
      expect(VaultSession.prototype.stop).toHaveBeenCalledTimes(2);
    });
  });
});
