import { z } from 'zod';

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
  hostPort: 'flaghub.hostPort',
} as const;

const InstanceId = z.string().uuid();

export const StartJob = z
  .object({
    kind: z.literal('start'),
    instanceId: InstanceId,
    image: z.string().regex(/^flaghub\/chal-[a-z0-9-]+:[\w.-]+$/),
    internalPort: z.number().int().min(1).max(65535),
    protocol: z.enum(['HTTP', 'TCP']),
    env: z.record(z.string().regex(/^[A-Z_][A-Z0-9_]*$/), z.string().max(4096)),
    expiresAt: z.string().datetime(),
    readonlyRootfs: z.boolean().default(false),
    limits: z.object({
      memory: z.string().regex(/^\d+[kmg]$/i),
      cpus: z.number().positive().max(64),
      pids: z.number().int().min(16).max(100_000),
    }),
  })
  .strict();
export type StartJob = z.infer<typeof StartJob>;

export const StopJob = z
  .object({
    kind: z.literal('stop'),
    instanceId: InstanceId,
    reason: z.enum(['user', 'expired', 'admin', 'shutdown', 'restart']),
  })
  .strict();
export type StopJob = z.infer<typeof StopJob>;

export const InstanceJob = z.discriminatedUnion('kind', [StartJob, StopJob]);
export type InstanceJob = z.infer<typeof InstanceJob>;

export type StartResult = {
  ok: true;
  kind: 'start';
  instanceId: string;
  containerId: string;
  networkId: string;
  hostPort: number;
};
export type StopResult = { ok: true; kind: 'stop'; instanceId: string; stopped: true };
export type InstanceJobResult = StartResult | StopResult;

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
