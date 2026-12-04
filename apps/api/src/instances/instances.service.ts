import { HttpStatus, Inject, Injectable, Logger } from '@nestjs/common';
import {
  type AdminInstanceListQuery,
  encodeInstanceState,
  INSTANCE_KEYS,
  instanceJobId,
  type StartJob,
  type StopJob,
  type InstanceView,
  type AdminInstanceView,
  type Paginated,
} from '@flaghub/shared';
import type {
  Challenge,
  Instance,
  InstanceContainer,
  InstanceStatus,
  Prisma,
} from '@prisma/client';
import type { Queue } from 'bullmq';
import type Redis from 'ioredis';
import { AuditService } from '../audit/audit.service';
import type { AuthUser } from '../auth/auth.types';
import { deployOf, deploySummary, hasDeployment, toEndpoints } from '../challenges/deployment';
import { FlagService } from '../challenges/flag.service';
import { AppException } from '../common/errors/app.exception';
import { pageArgs, paginated } from '../common/http/pagination';
import { APP_CONFIG } from '../config/config.module';
import type { AppConfig } from '../config/config.schema';
import { CtfConfigService } from '../ctf/ctf-config.service';
import { PrismaService } from '../prisma/prisma.service';
import { isUniqueViolation } from '../prisma/transactions';
import { LockBusyError, withLock } from '../redis/lock';
import { REDIS } from '../redis/redis.module';
import { TeamMembershipService } from '../teams/team-membership.service';
import { InstanceEventsService } from './instance-events.service';

export const INSTANCE_QUEUE = Symbol('INSTANCE_QUEUE');

export const ACTIVE: InstanceStatus[] = ['STARTING', 'RUNNING'];
const VISIBLE: InstanceStatus[] = ['STARTING', 'RUNNING', 'STOPPING'];
/** One lock for every start: keeps both the per-team and the global limit exact under races. */
const START_LOCK = 'lock:instances:start';
const JOB_RETENTION = { removeOnComplete: { age: 3600 }, removeOnFail: { age: 24 * 3600 } };

type WithChallenge = Instance & {
  challenge: Pick<Challenge, 'id' | 'title' | 'deploySpec' | 'attackboxEnabled'>;
  containers?: Pick<InstanceContainer, 'hostName' | 'containerId'>[];
};

/**
 * Challenge instances, API side (§13): limits under a Redis lock, the DB row as the source of
 * truth for players, the Redis state hash as the source of truth for the orchestrator, and BullMQ
 * jobs in between. Results come back through InstanceSyncService.
 */
@Injectable()
export class InstancesService {
  private readonly logger = new Logger(InstancesService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly memberships: TeamMembershipService,
    private readonly ctf: CtfConfigService,
    private readonly flags: FlagService,
    private readonly audit: AuditService,
    private readonly events: InstanceEventsService,
    @Inject(REDIS) private readonly redis: Redis,
    @Inject(INSTANCE_QUEUE) private readonly queue: Queue,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  // ---- Views ----------------------------------------------------------------------------------

  view(i: WithChallenge): InstanceView {
    const host = this.config.PUBLIC_HOST;
    const endpoints = i.status === 'RUNNING' ? toEndpoints(i.endpoints, host) : [];
    const first = endpoints[0];
    return {
      id: i.id,
      challengeId: i.challengeId,
      challengeTitle: i.challenge.title,
      status: i.status,
      host: first ? host : null,
      port: first?.port ?? null,
      connection: first?.connection ?? null,
      expiresAt: i.expiresAt.toISOString(),
      createdAt: i.createdAt.toISOString(),
      error: i.status === 'FAILED' ? i.error : null,
      kind: i.kind,
      endpoints,
      hosts: deploySummary(i.challenge).hosts,
    };
  }

  private readonly include = {
    challenge: { select: { id: true, title: true, deploySpec: true, attackboxEnabled: true } },
  } as const;

  private async teamOf(user: AuthUser): Promise<string> {
    const m = await this.memberships.find(user.id);
    if (!m) throw AppException.forbidden('You must be in a team');
    return m.teamId;
  }

  private async active(challengeId: string, teamId: string): Promise<WithChallenge | null> {
    return this.prisma.instance.findFirst({
      where: { challengeId, teamId, status: { in: ACTIVE } },
      include: this.include,
    });
  }

  async listTeam(user: AuthUser) {
    const teamId = await this.teamOf(user);
    const rows = await this.prisma.instance.findMany({
      where: { teamId, status: { in: VISIBLE } },
      include: this.include,
      orderBy: { createdAt: 'asc' },
    });
    return rows.map((r) => this.view(r));
  }

  /** The team's visible instance, or null (a normal state: answered with 204, not 404). */
  async getForChallenge(challengeId: string, user: AuthUser) {
    const teamId = await this.teamOf(user);
    const i = await this.prisma.instance.findFirst({
      where: { challengeId, teamId, status: { in: VISIBLE } },
      include: this.include,
      orderBy: { createdAt: 'desc' },
    });
    return i ? this.view(i) : null;
  }

  // ---- Start ----------------------------------------------------------------------------------

  async start(challengeId: string, user: AuthUser) {
    const teamId = await this.teamOf(user);
    const ch = await this.prisma.challenge.findFirst({
      where: { id: challengeId, state: 'PUBLISHED' },
      include: { flags: true },
    });
    if (!ch) throw AppException.notFound('Challenge not found');
    const deploy = deployOf(ch);
    if (!hasDeployment(deploy)) {
      throw AppException.badRequest('This challenge has no instance');
    }
    if (user.role !== 'ADMIN') await this.ctf.assertRunning();

    let instance: WithChallenge;
    try {
      instance = await withLock(this.redis, START_LOCK, () =>
        this.createRow(ch, deploy.hosts.length, teamId, user),
      );
    } catch (err) {
      if (err instanceof LockBusyError)
        throw AppException.conflict('Instance service is busy, retry shortly');
      throw err;
    }

    const job: StartJob = {
      kind: 'start',
      instanceId: instance.id,
      teamId,
      slug: ch.slug,
      deploy,
      // Per-team dynamic flags (§12.2), every one under its env var in every host; the HMAC key
      // never leaves the API.
      env: this.flags.flagEnv(ch, ch.flags, teamId),
      expiresAt: instance.expiresAt.toISOString(),
      limits: {
        memory: this.config.INSTANCE_MEMORY,
        cpus: this.config.INSTANCE_CPUS,
        pids: this.config.INSTANCE_PIDS,
      },
    };
    try {
      await this.queue.add('start', job, {
        jobId: instanceJobId('start', instance.id),
        attempts: 1,
        ...JOB_RETENTION,
      });
    } catch (err) {
      // Queue unreachable: do not leave a STARTING row that would block the team's slot.
      await this.markFailed(instance.id, 'QUEUE_UNAVAILABLE');
      throw err;
    }
    this.logger.log({ instanceId: instance.id, challengeId, teamId }, 'Instance start enqueued');
    this.emit(instance);
    return this.view(instance);
  }

  /** Limits + row creation; runs under START_LOCK. */
  private async createRow(
    ch: Challenge,
    hosts: number,
    teamId: string,
    user: AuthUser,
  ): Promise<WithChallenge> {
    const existing = await this.active(ch.id, teamId);
    if (existing) {
      throw AppException.conflict('An instance of this challenge is already active', {
        instance: this.view(existing),
      });
    }
    const [teamActive, globalActive, activeDeploys] = await Promise.all([
      this.prisma.instance.count({ where: { teamId, status: { in: ACTIVE } } }),
      this.prisma.instance.count({ where: { status: { in: ACTIVE } } }),
      this.prisma.instance.findMany({
        where: { status: { in: ACTIVE } },
        select: { challenge: { select: { deploySpec: true } } },
      }),
    ]);
    const containers = activeDeploys.reduce(
      (n, i) => n + Math.max(deployOf(i.challenge).hosts.length, 1),
      0,
    );
    if (teamActive >= this.config.INSTANCE_MAX_PER_TEAM) {
      throw new AppException(
        HttpStatus.TOO_MANY_REQUESTS,
        'INSTANCE_LIMIT',
        'Your team has too many running instances',
        {
          scope: 'team',
          limit: this.config.INSTANCE_MAX_PER_TEAM,
        },
      );
    }
    if (globalActive >= this.config.INSTANCE_MAX_GLOBAL) {
      throw new AppException(
        HttpStatus.TOO_MANY_REQUESTS,
        'INSTANCE_LIMIT',
        'The platform is at capacity, try again later',
        {
          scope: 'global',
          limit: this.config.INSTANCE_MAX_GLOBAL,
        },
      );
    }
    if (containers + hosts > this.config.INSTANCE_MAX_CONTAINERS_GLOBAL) {
      throw new AppException(
        HttpStatus.TOO_MANY_REQUESTS,
        'INSTANCE_LIMIT',
        'The platform is at capacity, try again later',
        { scope: 'containers', limit: this.config.INSTANCE_MAX_CONTAINERS_GLOBAL },
      );
    }
    const ttl = Math.min(
      ch.ttlSec ?? this.config.INSTANCE_DEFAULT_TTL,
      this.config.INSTANCE_MAX_TTL,
    );
    const expiresAt = new Date(Date.now() + ttl * 1000);
    try {
      const row = await this.prisma.instance.create({
        data: {
          challengeId: ch.id,
          teamId,
          startedById: user.id,
          status: 'STARTING',
          kind: ch.deployKind === 'LAB' ? 'LAB' : 'SINGLE',
          expiresAt,
        },
        include: this.include,
      });
      // The orchestrator's view: anything not in this hash is an orphan to remove.
      await this.redis.hset(
        INSTANCE_KEYS.state,
        row.id,
        encodeInstanceState('STARTING', expiresAt),
      );
      return row;
    } catch (err) {
      if (isUniqueViolation(err))
        throw AppException.conflict('An instance of this challenge is already active');
      throw err;
    }
  }

  // ---- Stop / restart / extend ----------------------------------------------------------------

  async stop(challengeId: string, user: AuthUser) {
    const teamId = await this.teamOf(user);
    const i = await this.active(challengeId, teamId);
    if (!i) throw AppException.notFound('No active instance');
    return this.view(await this.requestStop(i, 'user'));
  }

  async restart(challengeId: string, user: AuthUser) {
    const teamId = await this.teamOf(user);
    const i = await this.active(challengeId, teamId);
    if (i) await this.requestStop(i, 'restart');
    return this.start(challengeId, user);
  }

  async extend(challengeId: string, user: AuthUser) {
    const teamId = await this.teamOf(user);
    const i = await this.active(challengeId, teamId);
    if (!i || i.status !== 'RUNNING') throw AppException.notFound('No running instance');
    const remainingMs = i.expiresAt.getTime() - Date.now();
    if (remainingMs > this.config.INSTANCE_EXTEND_WINDOW_SEC * 1000) {
      throw AppException.conflict(
        `Extending is possible once ${Math.round(this.config.INSTANCE_EXTEND_WINDOW_SEC / 60)} minutes or less remain`,
      );
    }
    const ch = await this.prisma.challenge.findUniqueOrThrow({ where: { id: challengeId } });
    const ttl = Math.min(
      ch.ttlSec ?? this.config.INSTANCE_DEFAULT_TTL,
      this.config.INSTANCE_MAX_TTL,
    );
    const hardLimit = i.createdAt.getTime() + this.config.INSTANCE_MAX_TTL * 1000;
    const next = new Date(Math.min(i.expiresAt.getTime() + ttl * 1000, hardLimit));
    if (next.getTime() <= i.expiresAt.getTime())
      throw AppException.conflict('Maximum instance lifetime reached');
    const updated = await this.prisma.instance.update({
      where: { id: i.id },
      data: { expiresAt: next },
      include: this.include,
    });
    await this.redis.hset(INSTANCE_KEYS.state, i.id, encodeInstanceState('RUNNING', next));
    this.emit(updated);
    return this.view(updated);
  }

  /** STARTING/RUNNING → STOPPING and a stop job; the sync service finishes the transition. */
  async requestStop(i: WithChallenge, reason: StopJob['reason']): Promise<WithChallenge> {
    const updated = await this.prisma.instance.update({
      where: { id: i.id },
      data: { status: 'STOPPING' },
      include: this.include,
    });
    await this.enqueueStop(i.id, reason);
    this.emit(updated);
    return updated;
  }

  async enqueueStop(instanceId: string, reason: StopJob['reason'], suffix = ''): Promise<void> {
    const job: StopJob = { kind: 'stop', instanceId, reason };
    await this.queue.add('stop', job, {
      jobId: instanceJobId('stop', instanceId) + suffix,
      attempts: 3,
      backoff: { type: 'exponential', delay: 1000 },
      ...JOB_RETENTION,
    });
  }

  async markFailed(instanceId: string, error: string): Promise<void> {
    const updated = await this.prisma.instance.updateMany({
      where: { id: instanceId, status: { in: ['STARTING', 'STOPPING'] } },
      data: { status: 'FAILED', error: error.slice(0, 200), stoppedAt: new Date() },
    });
    await this.redis.hdel(INSTANCE_KEYS.state, instanceId);
    if (updated.count) {
      const row = await this.prisma.instance.findUnique({
        where: { id: instanceId },
        include: this.include,
      });
      if (row) this.emit(row);
    }
  }

  emit(i: WithChallenge): void {
    const v = this.view(i);
    this.events.emitStatus({
      teamId: i.teamId,
      challengeId: i.challengeId,
      instanceId: i.id,
      status: i.status,
      ...(v.host ? { host: v.host } : {}),
      ...(v.port ? { port: v.port } : {}),
      expiresAt: v.expiresAt,
      ...(v.error ? { error: v.error } : {}),
      kind: v.kind,
      endpoints: v.endpoints,
      hosts: v.hosts,
    });
  }

  // ---- Admin ----------------------------------------------------------------------------------

  async adminList(q: AdminInstanceListQuery): Promise<Paginated<AdminInstanceView>> {
    const where: Prisma.InstanceWhereInput = {
      ...(q.status ? { status: q.status } : q.active ? { status: { in: VISIBLE } } : {}),
      ...(q.teamId ? { teamId: q.teamId } : {}),
      ...(q.challengeId ? { challengeId: q.challengeId } : {}),
    };
    const [rows, total] = await Promise.all([
      this.prisma.instance.findMany({
        where,
        include: {
          ...this.include,
          team: { select: { id: true, name: true, slug: true } },
          startedBy: { select: { id: true, username: true } },
          containers: {
            select: { hostName: true, containerId: true },
            orderBy: { hostName: 'asc' },
          },
        },
        orderBy: { createdAt: 'desc' },
        ...pageArgs(q),
      }),
      this.prisma.instance.count({ where }),
    ]);
    return paginated(
      rows.map((r) => ({
        ...this.view(r),
        team: r.team,
        startedBy: r.startedBy,
        containerId: r.containers[0]?.containerId ?? null,
        containers: r.containers,
        stoppedAt: r.stoppedAt?.toISOString() ?? null,
      })),
      total,
      q,
    );
  }

  async adminKill(id: string, admin: AuthUser) {
    const i = await this.prisma.instance.findUnique({ where: { id }, include: this.include });
    if (!i) throw AppException.notFound('Instance not found');
    if (!ACTIVE.includes(i.status)) throw AppException.conflict(`Instance is already ${i.status}`);
    const updated = await this.requestStop(i, 'admin');
    await this.audit.log({
      actorId: admin.id,
      action: 'INSTANCE_KILL',
      targetType: 'Instance',
      targetId: id,
      meta: { teamId: i.teamId, challengeId: i.challengeId },
    });
    return this.view(updated);
  }
}
