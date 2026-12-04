import { z } from 'zod';
import { NormalizedDeploy } from '../schemas/deploy';

/**
 * Contract between the API (producer) and the orchestrator (consumer) for challenge instances
 * (§13.2). Both sides validate with these schemas so a payload drift fails loudly.
 */
export const INSTANCES_QUEUE = 'instances';

/** Redis keys shared by both services. */
export const INSTANCE_KEYS = {
  /** Hash instanceId → 'STARTING' | 'RUNNING', maintained by the API (reconciliation source). */
  state: 'instances:state',
  /** Set of free host ports (orchestrator). */
  freePorts: 'ports:free',
  /** port:<n> → instanceId while allocated (orchestrator). */
  port: (port: number) => `port:${port}`,
  /** Pub/sub channel: the orchestrator removed an instance on its own (expiry, orphan, gone). */
  expiredChannel: 'instances:expired',
} as const;

/** Docker labels set on every instance container and network. */
export const INSTANCE_LABELS = {
  marker: 'flaghub.instance',
  id: 'flaghub.instanceId',
  expiresAt: 'flaghub.expiresAt',
  /** v1: one published port per container (still read for containers started before v2). */
  hostPort: 'flaghub.hostPort',
  /** v2: comma-separated published ports of the container. */
  hostPorts: 'flaghub.hostPorts',
  teamId: 'flaghub.teamId',
  host: 'flaghub.host',
  /** Network label: the deployment network name (`dmz`, `default`). */
  net: 'flaghub.net',
  /** Network label: the team attackbox joins this network. */
  attachable: 'flaghub.attachable',
  /** Throwaway checker deployments carry the check id instead of an instance state entry. */
  check: 'flaghub.check',
} as const;

/** Redis key the orchestrator writes at boot: which runtime runs `machine` containers. */
export const SANDBOX_KEY = 'orchestrator:sandbox';
export const SandboxStatus = z.object({
  runtime: z.enum(['runsc', 'runc']),
  degraded: z.boolean(),
  checkedAt: z.string(),
});
export type SandboxStatus = z.infer<typeof SandboxStatus>;

/** Docker resource names of an instance. */
export const instanceNetworkName = (instanceId: string, net: string) => `fh-${instanceId}-${net}`;
export const instanceContainerName = (instanceId: string, host: string) =>
  `fh-${instanceId}-${host}`;

const InstanceId = z.string().uuid();

export const ResourceLimits = z.object({
  memory: z.string().regex(/^\d+[kmg]$/i),
  cpus: z.number().positive().max(64),
  pids: z.number().int().min(16).max(100_000),
});
export type ResourceLimits = z.infer<typeof ResourceLimits>;

export const FlagEnv = z.record(z.string().regex(/^[A-Z_][A-Z0-9_]*$/), z.string().max(4096));

/** Start a deployment (single or lab) for a team (§13.4). */
export const StartJob = z
  .object({
    kind: z.literal('start'),
    instanceId: InstanceId,
    teamId: z.string().uuid(),
    slug: z.string().regex(/^[a-z0-9-]{3,64}$/),
    deploy: NormalizedDeploy.refine((d) => d.kind !== 'none' && d.hosts.length > 0, {
      message: 'A start job needs a deployment',
    }),
    /** Every dynamic flag of the challenge, injected into every host. */
    env: FlagEnv,
    expiresAt: z.string().datetime(),
    /** `strict` hosts; machine and attackbox limits are orchestrator configuration. */
    limits: ResourceLimits,
  })
  .strict();
export type StartJob = z.infer<typeof StartJob>;

/** Do these images exist on the host? (PUT /author/challenges/:id/deploy) */
export const InspectJob = z
  .object({
    kind: z.literal('inspect'),
    images: z
      .array(z.string().regex(/^flaghub\/chal-[a-z0-9-]+:[\w.-]+$/))
      .min(1)
      .max(10),
  })
  .strict();
export type InspectJob = z.infer<typeof InspectJob>;

/** Every `flaghub/chal-*` image on the host (author image picker). */
export const ImagesJob = z.object({ kind: z.literal('images') }).strict();
export type ImagesJob = z.infer<typeof ImagesJob>;

export const StopJob = z
  .object({
    kind: z.literal('stop'),
    instanceId: InstanceId,
    reason: z.enum(['user', 'expired', 'admin', 'shutdown', 'restart']),
  })
  .strict();
export type StopJob = z.infer<typeof StopJob>;

export const AttackboxStartJob = z
  .object({
    kind: z.literal('attackbox:start'),
    attackboxId: z.string().uuid(),
    teamId: z.string().uuid(),
    expiresAt: z.string().datetime(),
  })
  .strict();
export type AttackboxStartJob = z.infer<typeof AttackboxStartJob>;

export const AttackboxStopJob = z
  .object({
    kind: z.literal('attackbox:stop'),
    attackboxId: z.string().uuid(),
    teamId: z.string().uuid(),
    reason: z.enum(['user', 'expired', 'idle', 'admin', 'shutdown']),
  })
  .strict();
export type AttackboxStopJob = z.infer<typeof AttackboxStopJob>;

export const InstanceJob = z.discriminatedUnion('kind', [
  StartJob,
  StopJob,
  InspectJob,
  ImagesJob,
  AttackboxStartJob,
  AttackboxStopJob,
]);
export type InstanceJob = z.infer<typeof InstanceJob>;

export interface EndpointResult {
  hostName: string;
  /** Published host port. */
  port: number;
  internalPort: number;
  protocol: 'http' | 'tcp' | 'ssh';
  label: string;
  user?: string;
}

export type StartResult = {
  ok: true;
  kind: 'start';
  instanceId: string;
  containers: { hostName: string; containerId: string }[];
  networks: string[];
  endpoints: EndpointResult[];
};
export type StopResult = { ok: true; kind: 'stop'; instanceId: string; stopped: true };
export type InspectResult = { ok: true; kind: 'inspect'; images: Record<string, boolean> };
export type ImagesResult = { ok: true; kind: 'images'; images: string[] };
export interface AttackboxIpResult {
  /** Docker network name (fh-term-<team> or fh-<instanceId>-<net>). */
  network: string;
  ip: string;
  instanceId?: string;
  net?: string;
}
export type AttackboxStartResult = {
  ok: true;
  kind: 'attackbox:start';
  attackboxId: string;
  containerId: string;
  ips: AttackboxIpResult[];
};
export type AttackboxStopResult = {
  ok: true;
  kind: 'attackbox:stop';
  attackboxId: string;
  stopped: true;
};
export type InstanceJobResult =
  | StartResult
  | StopResult
  | InspectResult
  | ImagesResult
  | AttackboxStartResult
  | AttackboxStopResult;

/** Message published on INSTANCE_KEYS.expiredChannel. */
export const InstanceExpiredEvent = z.object({
  instanceId: InstanceId,
  reason: z.enum(['expired', 'orphan', 'gone']),
});
export type InstanceExpiredEvent = z.infer<typeof InstanceExpiredEvent>;

/**
 * Value stored in INSTANCE_KEYS.state per instance. The expiry lives here (not in a Docker label,
 * which is immutable) so an extend by the API is seen by the orchestrator's reaper.
 */
export const InstanceStateEntry = z.object({
  s: z.enum(['STARTING', 'RUNNING']),
  e: z.number().int().nonnegative(),
});
export type InstanceStateEntry = z.infer<typeof InstanceStateEntry>;

export const encodeInstanceState = (status: InstanceStateEntry['s'], expiresAt: Date): string =>
  JSON.stringify({ s: status, e: expiresAt.getTime() });

/** Returns null for anything malformed, so one bad entry never breaks the reaper. */
export function decodeInstanceState(raw: string | null | undefined): InstanceStateEntry | null {
  if (!raw) return null;
  try {
    const parsed = InstanceStateEntry.safeParse(JSON.parse(raw));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

/** Deterministic job ids: one start and one stop per instance, so retries never duplicate work. */
export const instanceJobId = (kind: 'start' | 'stop', instanceId: string) =>
  `${kind}-${instanceId}`;
export const attackboxJobId = (kind: 'start' | 'stop', attackboxId: string) =>
  `abx-${kind}-${attackboxId}`;
