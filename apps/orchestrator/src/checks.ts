import {
  CHECKER_TEAM_ID,
  CheckJob,
  type CheckJobResult,
  INSTANCE_LABELS,
  instanceContainerName,
  instanceNetworkName,
  type ResourceLimits,
} from '@flaghub/shared';
import type { InstanceService } from './instances';
import type { Logger } from './logger';
import { type ProfileConfig, profileFor } from './profiles';
import type { ContainerRuntime } from './runtime';

export const CHECK_OUTPUT_MAX = 64 * 1024;
/** Slack after the solver timeout before a check deployment counts as abandoned. */
export const CHECK_GRACE_SEC = 120;

export interface CheckRunnerOptions {
  image: string;
  profiles: ProfileConfig;
  limits: ResourceLimits;
  now?: () => number;
}

/**
 * The solver container's command (the attackbox entrypoint runs its arguments instead of ttyd):
 * decode solve.py from the env, run it under a hard timeout.
 */
export const solverCommand = (timeoutSec: number) => [
  'sh',
  '-c',
  `printf %s "$SOLVER_B64" | base64 -d > /tmp/solve.py && exec timeout -k 5 ${timeoutSec} python3 /tmp/solve.py`,
];

/**
 * Solvability checks (§B5.6): a throwaway deployment for the checker team, then the solver in
 * an attackbox-profile container on the deployment's attachable networks (the real network path,
 * pivots included). Everything carries the check id and is removed in every outcome. The API
 * decides PASSED/FAILED from the output; this only reports what happened.
 */
export class CheckRunner {
  private readonly now: () => number;

  constructor(
    private readonly runtime: ContainerRuntime,
    private readonly instances: InstanceService,
    private readonly opts: CheckRunnerOptions,
    private readonly logger: Logger,
  ) {
    this.now = opts.now ?? Date.now;
  }

  async run(raw: unknown): Promise<CheckJobResult> {
    const parsed = CheckJob.safeParse(raw);
    if (!parsed.success)
      throw new Error(
        `INVALID_JOB: ${parsed.error.issues.map((i) => i.path.join('.') || '(root)').join(', ')}`,
      );
    const job = parsed.data;
    const started = this.now();
    const instanceId = job.checkId;
    const result = (
      status: CheckJobResult['status'],
      output: string,
      exitCode: number | null,
    ): CheckJobResult => ({
      ok: true,
      kind: 'check',
      checkId: job.checkId,
      status,
      exitCode,
      output: output.length > CHECK_OUTPUT_MAX ? output.slice(-CHECK_OUTPUT_MAX) : output,
      durationMs: this.now() - started,
    });

    const expiresAt = new Date(started + (job.timeoutSec + CHECK_GRACE_SEC) * 1000).toISOString();
    try {
      await this.instances.start(
        {
          kind: 'start',
          instanceId,
          teamId: CHECKER_TEAM_ID,
          slug: job.slug,
          deploy: job.deploy,
          env: job.env,
          expiresAt,
          limits: this.opts.limits,
        },
        { labels: { [INSTANCE_LABELS.check]: job.checkId }, attach: false },
      );
    } catch (err) {
      await this.instances.cleanup(instanceId);
      this.logger.warn({ checkId: job.checkId, err: String(err) }, 'Check deployment failed');
      return result('ERROR', `deployment failed: ${String((err as Error).message ?? err)}`, null);
    }

    try {
      const nets = job.deploy.attackboxNetworks.length
        ? job.deploy.attackboxNetworks
        : job.deploy.networks.slice(0, 1);
      const networks = new Map(
        (await this.runtime.listNetworks(INSTANCE_LABELS.marker))
          .filter((n) => n.labels[INSTANCE_LABELS.id] === instanceId)
          .map((n) => [n.name, n.id]),
      );
      const ids = nets
        .map((n) => networks.get(instanceNetworkName(instanceId, n)))
        .filter(Boolean) as string[];
      const entry = job.deploy.hosts.find((h) => h.entry) ?? job.deploy.hosts[0]!;
      const targets = job.deploy.hosts.flatMap((h) =>
        h.expose.map((e) => ({ host: h.name, port: e.port, protocol: e.protocol, label: e.label })),
      );
      const solverId = await this.runtime.createContainer({
        name: instanceContainerName(instanceId, 'solver'),
        image: this.opts.image,
        hostname: 'attackbox',
        labels: {
          [INSTANCE_LABELS.marker]: 'true',
          [INSTANCE_LABELS.id]: instanceId,
          [INSTANCE_LABELS.teamId]: CHECKER_TEAM_ID,
          [INSTANCE_LABELS.expiresAt]: expiresAt,
          [INSTANCE_LABELS.host]: 'solver',
          [INSTANCE_LABELS.check]: job.checkId,
        },
        env: {
          SOLVER_B64: job.solver,
          TARGET_HOST: entry.name,
          TARGET_PORTS: JSON.stringify(targets),
          EXPECTED_FLAGS: JSON.stringify(job.expected ?? {}),
        },
        network: { id: ids[0]!, aliases: ['attackbox'] },
        ports: [],
        profile: profileFor('attackbox', this.opts.profiles, this.opts.profiles.attackbox),
        readonlyRootfs: false,
        cmd: solverCommand(job.timeoutSec),
      });
      for (const id of ids.slice(1)) await this.runtime.connect(id, solverId);
      await this.runtime.startContainer(solverId);
      const exitCode = await this.runtime.waitContainer(solverId, (job.timeoutSec + 10) * 1000);
      const output = await this.runtime.logs(solverId, CHECK_OUTPUT_MAX);
      if (exitCode === null) return result('ERROR', `${output}\n[checker] CHECK_TIMEOUT`, null);
      return result(exitCode === 0 ? 'PASSED' : 'FAILED', output, exitCode);
    } catch (err) {
      this.logger.warn({ checkId: job.checkId, err: String(err) }, 'Check run failed');
      return result('ERROR', `checker failed: ${String((err as Error).message ?? err)}`, null);
    } finally {
      await this.instances.cleanup(instanceId);
    }
  }
}
