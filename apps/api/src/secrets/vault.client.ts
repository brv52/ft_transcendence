import { readFileSync } from 'node:fs';
import { request as httpsRequest } from 'node:https';
import { request as httpRequest } from 'node:http';

export interface VaultResponse {
  status: number;
  body: unknown;
}

/** Minimal transport so the client can be tested without a network. */
export type VaultTransport = (
  method: 'GET' | 'POST' | 'PUT',
  path: string,
  body: unknown,
  token: string | null,
) => Promise<VaultResponse>;

export class VaultError extends Error {
  constructor(
    message: string,
    public readonly status?: number,
  ) {
    super(message);
    this.name = 'VaultError';
  }
}

/** Node https transport honouring a custom CA (VAULT_CACERT). */
export function httpsTransport(
  addr: string,
  caCertPath?: string,
  timeoutMs = 5000,
): VaultTransport {
  const base = new URL(addr);
  const ca = caCertPath ? readFileSync(caCertPath) : undefined;
  const doRequest = base.protocol === 'http:' ? httpRequest : httpsRequest;
  return (method, path, body, token) =>
    new Promise((resolve, reject) => {
      const payload = body === undefined ? undefined : JSON.stringify(body);
      const req = doRequest(
        {
          protocol: base.protocol,
          hostname: base.hostname,
          port: base.port || (base.protocol === 'http:' ? 80 : 443),
          path: `/v1/${path.replace(/^\/+/, '')}`,
          method,
          ca,
          timeout: timeoutMs,
          headers: {
            Accept: 'application/json',
            ...(payload
              ? { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(payload) }
              : {}),
            ...(token ? { 'X-Vault-Token': token } : {}),
          },
        },
        (res) => {
          const chunks: Buffer[] = [];
          res.on('data', (c: Buffer) => chunks.push(c));
          res.on('end', () => {
            const text = Buffer.concat(chunks).toString('utf8');
            let parsed: unknown = null;
            try {
              parsed = text ? JSON.parse(text) : null;
            } catch {
              parsed = text;
            }
            resolve({ status: res.statusCode ?? 0, body: parsed });
          });
        },
      );
      req.on('timeout', () =>
        req.destroy(new Error(`Vault request timed out after ${timeoutMs}ms`)),
      );
      req.on('error', reject);
      if (payload) req.write(payload);
      req.end();
    });
}

export interface LoginResult {
  token: string;
  leaseDurationSec: number;
  renewable: boolean;
}

type Json = Record<string, unknown>;
const obj = (v: unknown): Json => (typeof v === 'object' && v !== null ? (v as Json) : {});

/** Thin, typed wrapper over the Vault HTTP API endpoints FlagHub uses. */
export class VaultClient {
  private token: string | null = null;

  constructor(private readonly transport: VaultTransport) {}

  setToken(token: string | null): void {
    this.token = token;
  }

  hasToken(): boolean {
    return this.token !== null;
  }

  private async call(method: 'GET' | 'POST' | 'PUT', path: string, body?: unknown): Promise<Json> {
    let res: VaultResponse;
    try {
      res = await this.transport(method, path, body, this.token);
    } catch (err) {
      throw new VaultError(
        `Vault unreachable: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
    if (res.status < 200 || res.status >= 300) {
      const errors = obj(res.body).errors;
      const detail =
        Array.isArray(errors) && errors.length ? errors.join('; ') : `HTTP ${res.status}`;
      throw new VaultError(`Vault ${method} ${path} failed: ${detail}`, res.status);
    }
    return obj(res.body);
  }

  async approleLogin(roleId: string, secretId: string): Promise<LoginResult> {
    const body = await this.call('POST', 'auth/approle/login', {
      role_id: roleId,
      secret_id: secretId,
    });
    const auth = obj(body.auth);
    if (typeof auth.client_token !== 'string')
      throw new VaultError('AppRole login returned no token');
    this.token = auth.client_token;
    return {
      token: auth.client_token,
      leaseDurationSec: Number(auth.lease_duration ?? 0),
      renewable: auth.renewable === true,
    };
  }

  async renewSelf(): Promise<LoginResult> {
    const body = await this.call('POST', 'auth/token/renew-self', {});
    const auth = obj(body.auth);
    return {
      token: String(auth.client_token ?? this.token ?? ''),
      leaseDurationSec: Number(auth.lease_duration ?? 0),
      renewable: auth.renewable === true,
    };
  }

  async lookupSelf(): Promise<{ ttlSec: number }> {
    const body = await this.call('GET', 'auth/token/lookup-self');
    return { ttlSec: Number(obj(body.data).ttl ?? 0) };
  }

  /** Reads a KV v2 secret under the `secret/` mount; returns its string fields. */
  async kvGet(path: string): Promise<Record<string, string>> {
    const body = await this.call('GET', `secret/data/${path}`);
    const data = obj(obj(body.data).data);
    return Object.fromEntries(Object.entries(data).map(([k, v]) => [k, String(v)]));
  }

  async transitEncrypt(key: string, plaintext: string): Promise<string> {
    const body = await this.call('POST', `transit/encrypt/${key}`, {
      plaintext: Buffer.from(plaintext, 'utf8').toString('base64'),
    });
    const ct = obj(body.data).ciphertext;
    if (typeof ct !== 'string') throw new VaultError('Transit encrypt returned no ciphertext');
    return ct;
  }

  async transitDecrypt(key: string, ciphertext: string): Promise<string> {
    const body = await this.call('POST', `transit/decrypt/${key}`, { ciphertext });
    const pt = obj(body.data).plaintext;
    if (typeof pt !== 'string') throw new VaultError('Transit decrypt returned no plaintext');
    return Buffer.from(pt, 'base64').toString('utf8');
  }
}
