import { z } from 'zod';
import { EXPOSE_PROTOCOLS, type ExposeProtocol, type InstanceType } from '../constants/enums';
import { CHALLENGE } from '../constants/limits';

/**
 * Challenge deployments (§13, §16.1): `none` (static challenge), `single` (one host, the v1
 * behaviour) or `lab` (several hosts on named networks, exactly one entry host). The input shape
 * is what authors write; `normalizeDeploy` expands it into the form stored in
 * `Challenge.deploySpec` and sent to the orchestrator.
 */

export const HostName = z
  .string()
  .regex(/^[a-z][a-z0-9-]{0,30}$/, 'Lowercase letters, digits and "-", starting with a letter');
export const NetName = z
  .string()
  .regex(/^[a-z][a-z0-9-]{0,15}$/, 'Lowercase letters, digits and "-" (max 16)');
/** Tag optional: `flaghub/chal-<slug>[-<host>]`; `:latest` is added by normalizeDeploy. */
export const ChalImage = z
  .string()
  .max(128)
  .regex(/^flaghub\/chal-[a-z0-9-]+(:[\w.-]+)?$/, 'Must be a flaghub/chal-* image');
export const SecurityName = z.enum(['strict', 'machine']);
export type SecurityName = z.infer<typeof SecurityName>;

const SshUser = z.string().regex(/^[a-z_][a-z0-9_-]{0,31}$/, 'Invalid user name');

export const ExposeSpec = z
  .object({
    port: z.number().int().min(1).max(65535),
    protocol: z.enum(EXPOSE_PROTOCOLS).default('http'),
    label: z.string().trim().min(1).max(40).optional(),
    /** ssh only: shown as `ssh <user>@host -p port`. */
    user: SshUser.optional(),
  })
  .strict();

export const HostSpec = z
  .object({
    name: HostName,
    image: ChalImage,
    networks: z.array(NetName).min(1).max(CHALLENGE.maxNetworks).optional(),
    entry: z.boolean().optional(),
    security: SecurityName.optional(),
    expose: z.array(ExposeSpec).max(CHALLENGE.maxExposedPorts).optional(),
  })
  .strict();

const DeployObject = z
  .object({
    kind: z.enum(['none', 'single', 'lab']),
    security: SecurityName.default('strict'),
    ttl: z
      .number()
      .int()
      .min(CHALLENGE.minInstanceTtlSec)
      .max(CHALLENGE.maxInstanceTtlSec)
      .optional(),
    attackbox: z.boolean().default(false),
    /** Applies to `strict` hosts only (machines need a writable filesystem). */
    readonlyRootfs: z.boolean().default(false),
    networks: z
      .array(z.object({ name: NetName }).strict())
      .min(1)
      .max(CHALLENGE.maxNetworks)
      .optional(),
    attackboxNetworks: z.array(NetName).min(1).max(CHALLENGE.maxNetworks).optional(),
    hosts: z.array(HostSpec).max(CHALLENGE.maxHosts).default([]),
  })
  .strict();

type DeployInput = z.infer<typeof DeployObject>;

const issue = (ctx: z.RefinementCtx, path: (string | number)[], message: string) =>
  ctx.addIssue({ code: 'custom', path, message });

function deployRules(d: DeployInput, ctx: z.RefinementCtx): void {
  if (d.kind === 'none') {
    if (d.hosts.length) issue(ctx, ['hosts'], 'A challenge without deployment has no hosts');
    if (d.networks) issue(ctx, ['networks'], 'Only labs declare networks');
    if (d.attackbox) issue(ctx, ['attackbox'], 'The attackbox needs a deployment');
    if (d.attackboxNetworks) issue(ctx, ['attackboxNetworks'], 'Only labs choose networks');
    return;
  }
  const names = d.hosts.map((h) => h.name);
  names.forEach((n, i) => {
    if (names.indexOf(n) !== i) issue(ctx, ['hosts', i, 'name'], 'Duplicate host name');
  });
  let exposed = 0;
  d.hosts.forEach((h, i) => {
    const ports = (h.expose ?? []).map((e) => e.port);
    ports.forEach((p, j) => {
      if (ports.indexOf(p) !== j) issue(ctx, ['hosts', i, 'expose', j, 'port'], 'Duplicate port');
    });
    (h.expose ?? []).forEach((e, j) => {
      if (e.user && e.protocol !== 'ssh')
        issue(ctx, ['hosts', i, 'expose', j, 'user'], 'Only ssh endpoints have a user');
    });
    exposed += ports.length;
  });
  if (exposed > CHALLENGE.maxExposedPorts)
    issue(ctx, ['hosts'], `At most ${CHALLENGE.maxExposedPorts} exposed ports per instance`);

  if (d.kind === 'single') {
    if (d.hosts.length !== 1)
      return issue(ctx, ['hosts'], 'A single deployment has exactly one host');
    const h = d.hosts[0]!;
    if (d.networks && (d.networks.length !== 1 || d.networks[0]!.name !== 'default'))
      issue(ctx, ['networks'], 'A single deployment uses the implicit "default" network');
    if (h.networks && (h.networks.length !== 1 || h.networks[0] !== 'default'))
      issue(
        ctx,
        ['hosts', 0, 'networks'],
        'A single deployment uses the implicit "default" network',
      );
    if (h.entry === false) issue(ctx, ['hosts', 0, 'entry'], 'The only host is the entry host');
    if (!h.expose?.length) issue(ctx, ['hosts', 0, 'expose'], 'Expose at least one port');
    if (d.attackboxNetworks && d.attackboxNetworks.join() !== 'default')
      issue(ctx, ['attackboxNetworks'], 'A single deployment only has the "default" network');
    return;
  }

  // lab
  if (d.hosts.length < CHALLENGE.minLabHosts)
    issue(ctx, ['hosts'], `A lab has ${CHALLENGE.minLabHosts}–${CHALLENGE.maxHosts} hosts`);
  if (!d.networks) return issue(ctx, ['networks'], 'A lab declares its networks');
  const nets = d.networks.map((n) => n.name);
  nets.forEach((n, i) => {
    if (nets.indexOf(n) !== i) issue(ctx, ['networks', i, 'name'], 'Duplicate network');
  });
  d.hosts.forEach((h, i) => {
    if (!h.networks) return issue(ctx, ['hosts', i, 'networks'], 'Required in a lab');
    h.networks.forEach((n, j) => {
      if (!nets.includes(n)) issue(ctx, ['hosts', i, 'networks', j], `Unknown network "${n}"`);
      if (h.networks!.indexOf(n) !== j) issue(ctx, ['hosts', i, 'networks', j], 'Duplicate');
    });
  });
  const entries = d.hosts.filter((h) => h.entry);
  if (entries.length !== 1) return issue(ctx, ['hosts'], 'A lab has exactly one entry host');
  const entry = entries[0]!;
  if (!entry.expose?.length)
    issue(ctx, ['hosts', d.hosts.indexOf(entry), 'expose'], 'The entry host must expose a port');
  for (const [i, n] of (d.attackboxNetworks ?? []).entries()) {
    if (!entry.networks?.includes(n))
      issue(ctx, ['attackboxNetworks', i], 'Must be one of the entry host networks');
  }
}

/** The `deploy` block as written by authors (challenge.yml v2, PUT /author/challenges/:id/deploy). */
export const DeploySpec = DeployObject.superRefine(deployRules);
export type DeploySpec = z.input<typeof DeploySpec>;

const NormalizedExpose = z
  .object({
    port: z.number().int().min(1).max(65535),
    protocol: z.enum(EXPOSE_PROTOCOLS),
    label: z.string().min(1).max(40),
    user: SshUser.optional(),
  })
  .strict();
export type NormalizedExpose = z.infer<typeof NormalizedExpose>;

const NormalizedHost = z
  .object({
    name: HostName,
    image: z.string().regex(/^flaghub\/chal-[a-z0-9-]+:[\w.-]+$/),
    networks: z.array(NetName).min(1).max(CHALLENGE.maxNetworks),
    entry: z.boolean(),
    security: SecurityName,
    readonlyRootfs: z.boolean(),
    expose: z.array(NormalizedExpose).max(CHALLENGE.maxExposedPorts),
  })
  .strict();
export type NormalizedHost = z.infer<typeof NormalizedHost>;

/** Stored in `Challenge.deploySpec` and carried by orchestrator jobs; validated on both sides. */
export const NormalizedDeploy = z
  .object({
    kind: z.enum(['none', 'single', 'lab']),
    security: SecurityName,
    ttl: z.number().int().positive().nullable(),
    attackbox: z.boolean(),
    networks: z.array(NetName).max(CHALLENGE.maxNetworks),
    attackboxNetworks: z.array(NetName).max(CHALLENGE.maxNetworks),
    hosts: z.array(NormalizedHost).max(CHALLENGE.maxHosts),
  })
  .strict();
export type NormalizedDeploy = z.infer<typeof NormalizedDeploy>;

export const NO_DEPLOY: NormalizedDeploy = {
  kind: 'none',
  security: 'strict',
  ttl: null,
  attackbox: false,
  networks: [],
  attackboxNetworks: [],
  hosts: [],
};

const withTag = (image: string) => (image.includes(':') ? image : `${image}:latest`);
const defaultLabel = (e: { protocol: ExposeProtocol; port: number }) =>
  e.protocol === 'http' ? 'Web' : e.protocol === 'ssh' ? 'SSH' : `TCP ${e.port}`;

/**
 * Expands a valid DeploySpec: tags on images, the implicit `default` network of a single
 * deployment, per-host security and entry flags, labels, and the attackbox networks (default: the
 * entry host's first network). Order of hosts is kept (the orchestrator starts the entry last).
 */
export function normalizeDeploy(input: DeploySpec): NormalizedDeploy {
  const d = DeploySpec.parse(input);
  if (d.kind === 'none') return { ...NO_DEPLOY };
  const single = d.kind === 'single';
  const networks = single ? ['default'] : d.networks!.map((n) => n.name);
  const hosts = d.hosts.map((h) => {
    const security = h.security ?? d.security;
    return {
      name: h.name,
      image: withTag(h.image),
      networks: single ? ['default'] : h.networks!,
      entry: single ? true : h.entry === true,
      security,
      readonlyRootfs: security === 'strict' && d.readonlyRootfs,
      expose: (h.expose ?? []).map((e) => ({
        port: e.port,
        protocol: e.protocol,
        label: e.label ?? defaultLabel(e),
        ...(e.user ? { user: e.user } : {}),
      })),
    };
  });
  const entry = hosts.find((h) => h.entry)!;
  return {
    kind: d.kind,
    security: d.security,
    ttl: d.ttl ?? null,
    attackbox: d.attackbox,
    networks,
    attackboxNetworks: d.attackboxNetworks ?? [entry.networks[0]!],
    hosts,
  };
}

/** Parses a stored `deploySpec` JSON value; anything invalid reads as "no deployment". */
export function readDeploy(value: unknown): NormalizedDeploy {
  const parsed = NormalizedDeploy.safeParse(value);
  return parsed.success ? parsed.data : { ...NO_DEPLOY };
}

export const entryHost = (d: NormalizedDeploy): NormalizedHost | null =>
  d.hosts.find((h) => h.entry) ?? null;

/** Most restrictive first: the challenge counts as `machine` if any host runs that profile. */
export const deploySecurity = (d: NormalizedDeploy): SecurityName =>
  d.hosts.some((h) => h.security === 'machine') ? 'machine' : 'strict';

/** v1 `instanceType` of a deployment, kept in views for compatibility. */
export function legacyInstanceType(d: NormalizedDeploy): InstanceType {
  const e = entryHost(d)?.expose[0];
  if (!e) return 'NONE';
  return e.protocol === 'http' ? 'HTTP' : 'TCP';
}

export interface LegacyInstanceConfig {
  instanceType: InstanceType;
  imageName?: string | null;
  internalPort?: number | null;
  instanceTtlSec?: number | null;
  readonlyRootfs?: boolean;
}

/** v1 instance fields → a single deployment with one host `main` (§16.1). */
export function deployFromLegacy(c: LegacyInstanceConfig): NormalizedDeploy {
  if (c.instanceType === 'NONE' || !c.imageName || !c.internalPort) return { ...NO_DEPLOY };
  return normalizeDeploy({
    kind: 'single',
    ttl: c.instanceTtlSec ?? undefined,
    readonlyRootfs: c.readonlyRootfs ?? false,
    hosts: [
      {
        name: 'main',
        image: c.imageName,
        expose: [
          {
            port: c.internalPort,
            protocol: c.instanceType === 'HTTP' ? 'http' : 'tcp',
            label: c.instanceType === 'HTTP' ? 'Web' : 'Service',
          },
        ],
      },
    ],
  });
}

/** v1 view of a single deployment (null fields for labs and static challenges). */
export function legacyInstanceConfig(d: NormalizedDeploy) {
  const host = d.kind === 'single' ? d.hosts[0] : undefined;
  return {
    instanceType: legacyInstanceType(d),
    imageName: host?.image ?? null,
    internalPort: host?.expose[0]?.port ?? null,
    instanceTtlSec: d.ttl,
    readonlyRootfs: host?.readonlyRootfs ?? false,
  };
}

/** Every image a deployment needs. */
export const deployImages = (d: NormalizedDeploy): string[] => [
  ...new Set(d.hosts.map((h) => h.image)),
];
