import { randomBytes } from 'node:crypto';
import { HttpStatus, Inject, Injectable, Logger } from '@nestjs/common';
import {
  type AdminAttackboxListQuery,
  type AdminAttackboxView,
  ATTACKBOX_KEYS,
  attackboxJobId,
  type AttackboxIp,
  type AttackboxStartJob,
  type AttackboxStopJob,
  type AttackboxView,
  encodeAttackboxState,
  type Paginated,
  TERMINAL_TICKET_TTL_SEC,
  terminalBasePath,
  terminalNetworkName,
  type TerminalTicketView,
} from '@flaghub/shared';
import type { Attackbox, AttackboxStatus, Prisma } from '@prisma/client';
import type { Queue } from 'bullmq';
import type Redis from 'ioredis';
import { SignJWT } from 'jose';
import { AuditService } from '../audit/audit.service';
import type { AuthUser } from '../auth/auth.types';
import { AppException } from '../common/errors/app.exception';
import { pageArgs, paginated } from '../common/http/pagination';
import { APP_CONFIG } from '../config/config.module';
import type { AppConfig } from '../config/config.schema';
import { CtfConfigService } from '../ctf/ctf-config.service';
import { RPC_QUEUE } from '../orchestrator/orchestrator-rpc.service';
import { PrismaService } from '../prisma/prisma.service';
import { isUniqueViolation } from '../prisma/transactions';
import { RealtimeService } from '../realtime/realtime.service';
import { LockBusyError, withLock } from '../redis/lock';
import { REDIS } from '../redis/redis.module';
import { APP_SECRETS, type AppSecrets } from '../secrets/secrets.types';
import { TeamMembershipService } from '../teams/team-membership.service';

export const ACTIVE_BOX: AttackboxStatus[] = ['STARTING', 'RUNNING'];
const VISIBLE_BOX: AttackboxStatus[] = ['STARTING', 'RUNNING', 'STOPPING'];
const START_LOCK = 'lock:attackbox:start';
const JOB_RETENTION = { removeOnComplete: { age: 3600 }, removeOnFail: { age: 24 * 3600 } };
export const TICKET_ISSUER = 'flaghub';
export const TICKET_AUDIENCE = 'terminal';

type WithStarter = Attackbox & { startedBy?: { id: string; username: string } | null };

interface StoredIp {
  network: string;
  ip: string;
  instanceId?: string;
  net?: string;
}

const storedIps = (v: unknown): StoredIp[] =>
  Array.isArray(v)
    ? v.filter(
        (x): x is StoredIp =>
          !!x && typeof x === 'object' && typeof x.network === 'string' && typeof x.ip === 'string',
      )
    : [];

/**
 * Attackboxes, API side (§13.7): one per team under a Redis lock, the DB row for players, the
 * Redis state hash for the orchestrator, BullMQ jobs in between (results: AttackboxSyncService).
 * The terminal itself is reached through the terminal gateway with a 60 s single-use ticket.
 */
@Injectable()
export class AttackboxService {
  private readonly logger = new Logger(AttackboxService.name);
  private readonly ticketKey: Uint8Array;

  constructor(
    private readonly prisma: PrismaService,
    private readonly memberships: TeamMembershipService,
    private readonly ctf: CtfConfigService,
    private readonly audit: AuditService,
    private readonly realtime: RealtimeService,
    @Inject(REDIS) private readonly redis: Redis,
    @Inject(RPC_QUEUE) private readonly queue: Queue,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    @Inject(APP_SECRETS) secrets: AppSecrets,
  ) {
    this.ticketKey = new TextEncoder().encode(secrets.terminalTicketSecret);
  }

  private assertEnabled(): void {
    if (!this.config.ATTACKBOX_ENABLED) throw AppException.notFound('Attackboxes are disabled');
  }

  private async teamOf(user: AuthUser): Promise<string> {
    const m = await this.memberships.find(user.id);
    if (!m) throw AppException.forbidden('You must be in a team');
    return m.teamId;
  }

  // ---- Views ----------------------------------------------------------------------------------

  /** Labels: "Terminal" for the team network, "<challenge> · <net>" for instance networks. */
  private async labels(boxes: Attackbox[]): Promise<Map<string, string>> {
    const ids = [
      ...new Set(
        boxes.flatMap((b) =>
          storedIps(b.ips)
            .map((i) => i.instanceId)
            .filter(Boolean),
        ),
      ),
    ] as string[];
    if (ids.length === 0) return new Map();
    const rows = await this.prisma.instance.findMany({
      where: { id: { in: ids } },
      select: { id: true, challenge: { select: { title: true } } },
    });
    return new Map(rows.map((r) => [r.id, r.challenge.title]));
  }

  private ipsView(b: Attackbox, titles: Map<string, string>): AttackboxIp[] {
    if (b.status !== 'RUNNING') return [];
    return storedIps(b.ips).map((i) => ({
      network: i.network,
      ip: i.ip,
      ...(i.instanceId ? { instanceId: i.instanceId } : {}),
      label: i.instanceId
        ? `${titles.get(i.instanceId) ?? 'Instance'} · ${i.net ?? 'network'}`
        : i.network === terminalNetworkName(b.teamId)
          ? 'Terminal'
          : i.network,
    }));
  }

  private async sessions(id: string): Promise<number> {
    const n = Number(await this.redis.get(ATTACKBOX_KEYS.sessions(id)).catch(() => 0));
    return Number.isFinite(n) && n > 0 ? n : 0;
  }

  async view(b: WithStarter, titles?: Map<string, string>): Promise<AttackboxView> {
    const t = titles ?? (await this.labels([b]));
    return {
      id: b.id,
      status: b.status,
      ips: this.ipsView(b, t),
      expiresAt: b.expiresAt.toISOString(),
      createdAt: b.createdAt.toISOString(),
      sessions: b.status === 'RUNNING' ? await this.sessions(b.id) : 0,
      startedBy: b.startedBy ?? null,
      error: b.status === 'FAILED' ? b.error : null,
    };
  }

  private readonly include = { startedBy: { select: { id: true, username: true } } } as const;

  async emit(b: Attackbox): Promise<void> {
    const v = await this.view(b);
    const payload = {
      attackboxId: v.id,
      status: v.status,
      ips: v.ips,
      expiresAt: v.expiresAt,
      sessions: v.sessions,
      ...(v.error ? { error: v.error } : {}),
    };
    this.realtime.toTeam(b.teamId, 'attackbox:status', payload);
    this.realtime.toAdmins('admin:attackbox', { ...payload, teamId: b.teamId });
  }

  private async visible(teamId: string): Promise<WithStarter | null> {
    return this.prisma.attackbox.findFirst({
      where: { teamId, status: { in: VISIBLE_BOX } },
      include: this.include,
      orderBy: { createdAt: 'desc' },
    });
  }

  /** GET /attackbox — null (204) when the team has none. */
  async get(user: AuthUser): Promise<AttackboxView | null> {
    this.assertEnabled();
    const b = await this.visible(await this.teamOf(user));
    return b ? this.view(b) : null;
  }

  // ---- Lifecycle ------------------------------------------------------------------------------

  async start(user: AuthUser): Promise<AttackboxView> {
    this.assertEnabled();
    const teamId = await this.teamOf(user);
    if (user.role !== 'ADMIN') await this.ctf.assertRunning();
    let box: WithStarter;
    try {
      box = await withLock(this.redis, START_LOCK, () => this.createRow(teamId, user));
    } catch (err) {
      if (err instanceof LockBusyError)
        throw AppException.conflict('Attackbox service is busy, retry shortly');
      throw err;
    }
    const job: AttackboxStartJob = {
      kind: 'attackbox:start',
      attackboxId: box.id,
      teamId,
      expiresAt: box.expiresAt.toISOString(),
    };
    try {
      await this.queue.add('attackbox:start', job, {
        jobId: attackboxJobId('start', box.id),
        attempts: 1,
        ...JOB_RETENTION,
      });
    } catch (err) {
      await this.markFailed(box.id, 'QUEUE_UNAVAILABLE');
      throw err;
    }
    this.logger.log({ attackboxId: box.id, teamId }, 'Attackbox start enqueued');
    await this.emit(box);
    return this.view(box);
  }

  private async createRow(teamId: string, user: AuthUser): Promise<WithStarter> {
    const existing = await this.prisma.attackbox.findFirst({
      where: { teamId, status: { in: ACTIVE_BOX } },
      include: this.include,
    });
    if (existing)
      throw AppException.conflict('Your team already has an attackbox', {
        attackbox: await this.view(existing),
      });
    const active = await this.prisma.attackbox.count({ where: { status: { in: ACTIVE_BOX } } });
    if (active >= this.config.ATTACKBOX_MAX_GLOBAL)
      throw new AppException(
        HttpStatus.TOO_MANY_REQUESTS,
        'ATTACKBOX_LIMIT',
        'Every attackbox slot is in use, try again later',
        { scope: 'global', limit: this.config.ATTACKBOX_MAX_GLOBAL },
      );
    // createdAt from the same clock as expiresAt: the lifetime cap is computed from it.
    const createdAt = new Date();
    const expiresAt = new Date(createdAt.getTime() + this.config.ATTACKBOX_TTL * 1000);
    try {
      const row = await this.prisma.attackbox.create({
        data: { teamId, startedById: user.id, status: 'STARTING', createdAt, expiresAt },
        include: this.include,
      });
      await this.redis.hset(
        ATTACKBOX_KEYS.state,
        row.id,
        encodeAttackboxState('STARTING', expiresAt, teamId),
      );
      return row;
    } catch (err) {
      if (isUniqueViolation(err)) throw AppException.conflict('Your team already has an attackbox');
      throw err;
    }
  }

  async extend(user: AuthUser): Promise<AttackboxView> {
    this.assertEnabled();
    const teamId = await this.teamOf(user);
    const b = await this.prisma.attackbox.findFirst({
      where: { teamId, status: 'RUNNING' },
      include: this.include,
    });
    if (!b) throw AppException.notFound('No running attackbox');
    const hardLimit = b.createdAt.getTime() + this.config.ATTACKBOX_MAX_TTL * 1000;
    const next = new Date(
      Math.min(b.expiresAt.getTime() + this.config.ATTACKBOX_TTL * 1000, hardLimit),
    );
    if (next.getTime() <= b.expiresAt.getTime())
      throw AppException.conflict('Maximum attackbox lifetime reached');
    const updated = await this.prisma.attackbox.update({
      where: { id: b.id },
      data: { expiresAt: next },
      include: this.include,
    });
    await this.redis.hset(
      ATTACKBOX_KEYS.state,
      b.id,
      encodeAttackboxState('RUNNING', next, teamId),
    );
    await this.emit(updated);
    return this.view(updated);
  }

  async stop(user: AuthUser): Promise<AttackboxView> {
    this.assertEnabled();
    const teamId = await this.teamOf(user);
    const b = await this.prisma.attackbox.findFirst({
      where: { teamId, status: { in: ACTIVE_BOX } },
      include: this.include,
    });
    if (!b) throw AppException.notFound('No active attackbox');
    return this.view(await this.requestStop(b, 'user'));
  }

  async requestStop(b: Attackbox, reason: AttackboxStopJob['reason']): Promise<WithStarter> {
    const updated = await this.prisma.attackbox.update({
      where: { id: b.id },
      data: { status: 'STOPPING' },
      include: this.include,
    });
    await this.enqueueStop(b.id, b.teamId, reason);
    await this.emit(updated);
    return updated;
  }

  async enqueueStop(
    attackboxId: string,
    teamId: string,
    reason: AttackboxStopJob['reason'],
    suffix = '',
  ): Promise<void> {
    const job: AttackboxStopJob = { kind: 'attackbox:stop', attackboxId, teamId, reason };
    await this.queue.add('attackbox:stop', job, {
      jobId: attackboxJobId('stop', attackboxId) + suffix,
      attempts: 3,
      backoff: { type: 'exponential', delay: 1000 },
      ...JOB_RETENTION,
    });
  }

  async markFailed(attackboxId: string, error: string): Promise<void> {
    const moved = await this.prisma.attackbox.updateMany({
      where: { id: attackboxId, status: { in: ['STARTING', 'STOPPING'] } },
      data: { status: 'FAILED', error: error.slice(0, 200), stoppedAt: new Date() },
    });
    await this.redis.hdel(ATTACKBOX_KEYS.state, attackboxId);
    if (moved.count) {
      const row = await this.prisma.attackbox.findUnique({ where: { id: attackboxId } });
      if (row) await this.emit(row);
    }
  }

  // ---- Terminal tickets -----------------------------------------------------------------------

  /**
   * POST /attackbox/ticket: a 60 s JWT bound to (user, team, attackbox) with a random id the
   * gateway accepts once. Only members of the owning team get one (admins included).
   */
  async ticket(user: AuthUser, ip?: string): Promise<TerminalTicketView> {
    this.assertEnabled();
    const teamId = await this.teamOf(user);
    const b = await this.prisma.attackbox.findFirst({ where: { teamId, status: 'RUNNING' } });
    if (!b) throw AppException.conflict('The attackbox is not running');
    const sid = randomBytes(16).toString('hex');
    const expiresAt = new Date(Date.now() + TERMINAL_TICKET_TTL_SEC * 1000);
    const token = await new SignJWT({ tid: teamId, abx: b.id, sid })
      .setProtectedHeader({ alg: 'HS256', typ: 'JWT' })
      .setSubject(user.id)
      .setIssuer(TICKET_ISSUER)
      .setAudience(TICKET_AUDIENCE)
      .setIssuedAt()
      .setExpirationTime(Math.floor(expiresAt.getTime() / 1000))
      .sign(this.ticketKey);
    await this.audit.log({
      actorId: user.id,
      action: 'TERMINAL_TICKET',
      targetType: 'Attackbox',
      targetId: b.id,
      ip: ip?.slice(0, 64),
    });
    return {
      url: `${terminalBasePath(b.id)}/?t=${encodeURIComponent(token)}`,
      expiresAt: expiresAt.toISOString(),
    };
  }

  // ---- Admin ----------------------------------------------------------------------------------

  async adminList(q: AdminAttackboxListQuery): Promise<Paginated<AdminAttackboxView>> {
    const where: Prisma.AttackboxWhereInput = {
      ...(q.status ? { status: q.status } : q.active ? { status: { in: VISIBLE_BOX } } : {}),
      ...(q.teamId ? { teamId: q.teamId } : {}),
    };
    const [rows, total] = await Promise.all([
      this.prisma.attackbox.findMany({
        where,
        include: { ...this.include, team: { select: { id: true, name: true, slug: true } } },
        orderBy: { createdAt: 'desc' },
        ...pageArgs(q),
      }),
      this.prisma.attackbox.count({ where }),
    ]);
    const titles = await this.labels(rows);
    const items = await Promise.all(
      rows.map(async (r) => ({
        ...(await this.view(r, titles)),
        team: r.team,
        containerId: r.containerId,
        stoppedAt: r.stoppedAt?.toISOString() ?? null,
      })),
    );
    return paginated(items, total, q);
  }

  async adminKill(id: string, admin: AuthUser): Promise<AttackboxView> {
    const b = await this.prisma.attackbox.findUnique({ where: { id }, include: this.include });
    if (!b) throw AppException.notFound('Attackbox not found');
    if (!ACTIVE_BOX.includes(b.status))
      throw AppException.conflict(`Attackbox is already ${b.status}`);
    const updated = await this.requestStop(b, 'admin');
    await this.audit.log({
      actorId: admin.id,
      action: 'ATTACKBOX_KILL',
      targetType: 'Attackbox',
      targetId: id,
      meta: { teamId: b.teamId },
    });
    return this.view(updated);
  }
}
