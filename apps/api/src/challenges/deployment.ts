import {
  type DeploySummary,
  type EndpointResult,
  type InstanceEndpoint,
  legacyInstanceType,
  type NormalizedDeploy,
  readDeploy,
} from '@flaghub/shared';

/** The challenge columns describing its deployment. */
export interface DeployColumns {
  deploySpec: unknown;
  attackboxEnabled: boolean;
}

export const deployOf = (c: Pick<DeployColumns, 'deploySpec'>): NormalizedDeploy =>
  readDeploy(c.deploySpec);

export const hasDeployment = (d: NormalizedDeploy) => d.kind !== 'none' && d.hosts.length > 0;

/** What players may know about a deployment: host names and roles, never images or networks. */
export function deploySummary(c: DeployColumns): DeploySummary {
  const d = deployOf(c);
  return {
    kind: d.kind === 'lab' ? 'LAB' : d.kind === 'single' ? 'SINGLE' : 'NONE',
    security: d.hosts.some((h) => h.security === 'machine') ? 'MACHINE' : 'STRICT',
    attackbox: c.attackboxEnabled,
    hosts: d.hosts.map((h) => ({ name: h.name, entry: h.entry, exposed: h.expose.length > 0 })),
  };
}

export const instanceTypeOf = (c: Pick<DeployColumns, 'deploySpec'>) =>
  legacyInstanceType(deployOf(c));

export function connectionString(
  e: Pick<InstanceEndpoint, 'protocol' | 'port' | 'user'>,
  host: string,
) {
  switch (e.protocol) {
    case 'http':
      return `http://${host}:${e.port}`;
    case 'ssh':
      return `ssh ${e.user ? `${e.user}@` : ''}${host} -p ${e.port}`;
    default:
      return `nc ${host} ${e.port}`;
  }
}

const isEndpoint = (v: unknown): v is EndpointResult =>
  !!v &&
  typeof v === 'object' &&
  typeof (v as EndpointResult).hostName === 'string' &&
  Number.isInteger((v as EndpointResult).port) &&
  ['http', 'tcp', 'ssh'].includes((v as EndpointResult).protocol);

/** Stored Instance.endpoints → player endpoints (garbage entries are dropped). */
export function toEndpoints(stored: unknown, host: string): InstanceEndpoint[] {
  if (!Array.isArray(stored)) return [];
  return stored.filter(isEndpoint).map((e) => ({
    hostName: e.hostName,
    host,
    port: e.port,
    protocol: e.protocol,
    label: typeof e.label === 'string' ? e.label : e.protocol.toUpperCase(),
    ...(e.user ? { user: e.user } : {}),
    connection: connectionString(e, host),
  }));
}

/** `PREFIX{...}` when any flag is dynamic. */
export const flagFormat = (prefix: string, flags: readonly { type: string }[]) =>
  flags.some((f) => f.type === 'DYNAMIC') ? `${prefix}{...}` : null;
