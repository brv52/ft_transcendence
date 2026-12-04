import { describe, expect, it } from 'vitest';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync } from 'node:fs';
import { createServer as createHttpServer, type Server } from 'node:http';
import { createServer as createHttpsServer } from 'node:https';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { httpsTransport, VaultClient, VaultError, type VaultTransport } from '../src/vault.client';

const fake = (
  handler: (
    m: string,
    p: string,
    b: unknown,
    t: string | null,
  ) => { status: number; body: unknown },
) => {
  const calls: { method: string; path: string; body: unknown; token: string | null }[] = [];
  const transport: VaultTransport = async (method, path, body, token) => {
    calls.push({ method, path, body, token });
    return handler(method, path, body, token);
  };
  return { transport, calls };
};

describe('VaultClient', () => {
  it('logs in with AppRole and uses the token afterwards', async () => {
    const { transport, calls } = fake((_m, p) =>
      p === 'auth/approle/login'
        ? {
            status: 200,
            body: { auth: { client_token: 'hvs.abc', lease_duration: 3600, renewable: true } },
          }
        : { status: 200, body: { data: { data: { password: 'pw' } } } },
    );
    const c = new VaultClient(transport);
    expect(c.hasToken()).toBe(false);
    await expect(c.approleLogin('rid', 'sid')).resolves.toEqual({
      token: 'hvs.abc',
      leaseDurationSec: 3600,
      renewable: true,
    });
    expect(calls[0]).toMatchObject({
      method: 'POST',
      body: { role_id: 'rid', secret_id: 'sid' },
      token: null,
    });
    await expect(c.kvGet('flaghub/db')).resolves.toEqual({ password: 'pw' });
    expect(calls[1]).toMatchObject({
      method: 'GET',
      path: 'secret/data/flaghub/db',
      token: 'hvs.abc',
    });
    expect(c.hasToken()).toBe(true);
  });

  it('stringifies non-string KV values and tolerates missing data', async () => {
    const c = new VaultClient(
      fake(() => ({ status: 200, body: { data: { data: { n: 5 } } } })).transport,
    );
    await expect(c.kvGet('x')).resolves.toEqual({ n: '5' });
    const empty = new VaultClient(fake(() => ({ status: 200, body: null })).transport);
    await expect(empty.kvGet('x')).resolves.toEqual({});
  });

  it('base64-encodes transit plaintext and decodes the result', async () => {
    const { transport, calls } = fake((_m, p, b) =>
      p.startsWith('transit/encrypt')
        ? {
            status: 200,
            body: { data: { ciphertext: `vault:v1:${(b as { plaintext: string }).plaintext}` } },
          }
        : { status: 200, body: { data: { plaintext: Buffer.from('héllo').toString('base64') } } },
    );
    const c = new VaultClient(transport);
    c.setToken('t');
    await expect(c.transitEncrypt('totp', 'héllo')).resolves.toBe(
      `vault:v1:${Buffer.from('héllo').toString('base64')}`,
    );
    await expect(c.transitDecrypt('totp', 'vault:v1:x')).resolves.toBe('héllo');
    expect(calls[1]).toMatchObject({
      path: 'transit/decrypt/totp',
      body: { ciphertext: 'vault:v1:x' },
    });
  });

  it('renews and looks up its own token', async () => {
    const c = new VaultClient(
      fake((_m, p) =>
        p === 'auth/token/renew-self'
          ? { status: 200, body: { auth: { lease_duration: 1800, renewable: true } } }
          : { status: 200, body: { data: { ttl: 42 } } },
      ).transport,
    );
    c.setToken('t');
    await expect(c.renewSelf()).resolves.toEqual({
      token: 't',
      leaseDurationSec: 1800,
      renewable: true,
    });
    await expect(c.lookupSelf()).resolves.toEqual({ ttlSec: 42 });
  });

  it('turns HTTP errors into VaultError with status and Vault messages', async () => {
    const c = new VaultClient(
      fake(() => ({ status: 403, body: { errors: ['permission denied'] } })).transport,
    );
    const err = await c.kvGet('flaghub/jwt').catch((e: unknown) => e);
    expect(err).toBeInstanceOf(VaultError);
    expect(err).toMatchObject({
      status: 403,
      message: expect.stringContaining('permission denied'),
    });
    const c2 = new VaultClient(fake(() => ({ status: 503, body: 'sealed' })).transport);
    await expect(c2.lookupSelf()).rejects.toThrow('HTTP 503');
  });

  it('reports network failures as "Vault unreachable"', async () => {
    const c = new VaultClient(async () => {
      throw new Error('connect ECONNREFUSED');
    });
    await expect(c.lookupSelf()).rejects.toThrow('Vault unreachable: connect ECONNREFUSED');
    const c2 = new VaultClient(async () => {
      throw 'weird';
    });
    await expect(c2.lookupSelf()).rejects.toThrow('Vault unreachable: weird');
  });

  it('rejects malformed success responses', async () => {
    const c = new VaultClient(fake(() => ({ status: 200, body: { auth: {} } })).transport);
    await expect(c.approleLogin('a', 'b')).rejects.toThrow('no token');
    await expect(c.transitEncrypt('k', 'x')).rejects.toThrow('no ciphertext');
    await expect(c.transitDecrypt('k', 'x')).rejects.toThrow('no plaintext');
  });
});

describe('httpsTransport', () => {
  let opensslOk = true;
  try {
    execFileSync('openssl', ['version'], { stdio: 'ignore' });
  } catch {
    opensslOk = false;
  }
  const itTls = opensslOk ? it : it.skip;

  const listen = (s: Server) =>
    new Promise<number>((r) =>
      s.listen(0, '127.0.0.1', () => r((s.address() as AddressInfo).port)),
    );
  const close = (s: Server) => new Promise((r) => s.close(r));

  itTls('verifies the server against the configured CA and sends token + JSON', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'vault-tls-'));
    execFileSync(
      'openssl',
      [
        'req',
        '-x509',
        '-newkey',
        'rsa:2048',
        '-nodes',
        '-days',
        '1',
        '-subj',
        '/CN=localhost',
        '-addext',
        'subjectAltName=IP:127.0.0.1',
        '-keyout',
        join(dir, 'k.pem'),
        '-out',
        join(dir, 'c.pem'),
      ],
      { stdio: 'ignore' },
    );
    let seen: { token?: string | string[]; body?: string; url?: string } = {};
    const server = createHttpsServer(
      { key: readFileSync(join(dir, 'k.pem')), cert: readFileSync(join(dir, 'c.pem')) },
      (req, res) => {
        let body = '';
        req.on('data', (c) => (body += c));
        req.on('end', () => {
          seen = { token: req.headers['x-vault-token'], body, url: req.url };
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end('{"ok":true}');
        });
      },
    );
    const port = await listen(server);
    try {
      const t = httpsTransport(`https://127.0.0.1:${port}`, join(dir, 'c.pem'));
      await expect(t('POST', '/auth/x', { a: 1 }, 'tok')).resolves.toEqual({
        status: 200,
        body: { ok: true },
      });
      expect(seen).toEqual({ token: 'tok', body: '{"a":1}', url: '/v1/auth/x' });
      // without the CA the self-signed certificate is rejected
      await expect(
        httpsTransport(`https://127.0.0.1:${port}`)('GET', 'x', undefined, null),
      ).rejects.toThrow();
    } finally {
      await close(server);
    }
  });

  it('supports plain http (dev), non-JSON bodies, empty bodies and timeouts', async () => {
    const server = createHttpServer((req, res) => {
      if (req.url === '/v1/slow') return; // never answers
      if (req.url === '/v1/empty') return void res.writeHead(204).end();
      res.writeHead(500);
      res.end('not json');
    });
    const port = await listen(server);
    try {
      const t = httpsTransport(`http://127.0.0.1:${port}`, undefined, 200);
      await expect(t('GET', 'text', undefined, null)).resolves.toEqual({
        status: 500,
        body: 'not json',
      });
      await expect(t('GET', 'empty', undefined, null)).resolves.toEqual({
        status: 204,
        body: null,
      });
      await expect(t('GET', 'slow', undefined, null)).rejects.toThrow('timed out');
    } finally {
      server.closeAllConnections();
      await close(server);
    }
  });

  it('fails fast for a missing CA file', () => {
    const missing = join(tmpdir(), 'definitely-missing-ca.pem');
    expect(() => httpsTransport('https://vault:8200', missing)).toThrow();
  });
});
