import { Inject, Logger, type OnModuleDestroy } from '@nestjs/common';
import {
  ConnectedSocket,
  type OnGatewayConnection,
  type OnGatewayDisconnect,
  type OnGatewayInit,
  SubscribeMessage,
  WebSocketGateway,
} from '@nestjs/websockets';
import {
  type ClientToServerEvents,
  type ServerToClientEvents,
  type SocketData,
  type WsAck,
  WS_NAMESPACE,
  WS_ROOMS,
} from '@flaghub/shared';
import { createAdapter } from '@socket.io/redis-adapter';
import type Redis from 'ioredis';
import type { Socket } from 'socket.io';
import { SessionVersionService } from '../auth/session-version.service';
import { TokenService } from '../auth/token.service';
import { CtfConfigService } from '../ctf/ctf-config.service';
import { InstanceEventsService } from '../instances/instance-events.service';
import { PrismaService } from '../prisma/prisma.service';
import { ScoringService, toScoreRows } from '../scoring/scoring.service';
import { TeamMembershipService } from '../teams/team-membership.service';
import { PresenceService } from './presence.service';
import { RealtimeService, type WsNamespace } from './realtime.service';

export const WS_PUB = Symbol('WS_PUB');
export const WS_SUB = Symbol('WS_SUB');

type WsSocket = Socket<
  ClientToServerEvents,
  ServerToClientEvents,
  Record<string, never>,
  SocketData
>;

const PRESENCE_SWEEP_MS = 30_000;
/** setTimeout's ceiling (~24.8 days); longer delays would fire immediately. */
const MAX_TIMER_MS = 2 ** 31 - 1;
/** Per-socket budget for client events: a misbehaving client cannot hammer Redis/DB. */
const EVENT_BUDGET = { max: 30, windowMs: 10_000 };

export class WsAuthError extends Error {
  constructor() {
    super('unauthorized');
  }
}

/**
 * Socket.IO gateway (§11): namespace `/ws`. The handshake token is optional; guests may only
 * subscribe to the scoreboard. Authenticated sockets auto-join `user:<id>`, `team:<id>` and
 * `role:admin`. The Redis adapter fans emits out across API replicas.
 */
@WebSocketGateway({ namespace: WS_NAMESPACE, transports: ['websocket', 'polling'] })
export class RealtimeGateway
  implements OnGatewayInit, OnGatewayConnection, OnGatewayDisconnect, OnModuleDestroy
{
  private readonly logger = new Logger(RealtimeGateway.name);
  private readonly expiryTimers = new WeakMap<WsSocket, NodeJS.Timeout>();
  private readonly budgets = new WeakMap<WsSocket, { count: number; resetAt: number }>();
  private sweepTimer: NodeJS.Timeout | null = null;
  private unsubscribeInstances: (() => void) | null = null;
  private ns: WsNamespace | null = null;

  constructor(
    private readonly realtime: RealtimeService,
    private readonly presence: PresenceService,
    private readonly tokens: TokenService,
    private readonly sessions: SessionVersionService,
    private readonly memberships: TeamMembershipService,
    private readonly scoring: ScoringService,
    private readonly ctf: CtfConfigService,
    private readonly instanceEvents: InstanceEventsService,
    private readonly prisma: PrismaService,
    @Inject(WS_PUB) private readonly pub: Redis,
    @Inject(WS_SUB) private readonly sub: Redis,
  ) {}

  afterInit(ns: WsNamespace): void {
    this.ns = ns;
    ns.server.adapter(createAdapter(this.pub, this.sub));
    ns.use((socket, next) => {
      this.authenticate(socket as WsSocket).then(
        () => next(),
        (err: unknown) => {
          if (!(err instanceof WsAuthError))
            this.logger.warn({ err: String(err) }, 'WebSocket auth error');
          next(new Error('unauthorized'));
        },
      );
    });
    this.realtime.attach(ns);
    this.unsubscribeInstances = this.instanceEvents.onStatus(({ teamId, ...status }) => {
      this.realtime.toTeam(teamId, 'instance:status', status);
      this.realtime.toAdmins('admin:instance', { ...status, teamId });
    });
    this.sweepTimer = setInterval(() => void this.sweepPresence(), PRESENCE_SWEEP_MS);
    this.sweepTimer.unref();
  }

  onModuleDestroy(): void {
    if (this.sweepTimer) clearInterval(this.sweepTimer);
    this.unsubscribeInstances?.();
  }

  // ---- Handshake ------------------------------------------------------------------------------

  /** Same checks as the HTTP guard: signature, expiry, session version (bans bump it). */
  async authenticate(socket: WsSocket): Promise<void> {
    const raw: unknown = socket.handshake.auth?.token;
    if (raw === undefined || raw === null || raw === '') {
      socket.data = { userId: null, role: 'GUEST', teamId: null };
      return;
    }
    if (typeof raw !== 'string') throw new WsAuthError();
    let claims;
    try {
      claims = await this.tokens.verifyAccess(raw);
    } catch {
      throw new WsAuthError();
    }
    const current = await this.sessions.get(claims.sub);
    if (current === null || current !== claims.sv) throw new WsAuthError();
    const membership = await this.memberships.find(claims.sub);
    socket.data = { userId: claims.sub, role: claims.role, teamId: membership?.teamId ?? null };
    if (claims.exp) {
      // The client reconnects with a fresh token; an expired one must not keep receiving events.
      const ms = Math.min(claims.exp * 1000 - Date.now(), MAX_TIMER_MS);
      const t = setTimeout(() => socket.disconnect(true), Math.max(ms, 0));
      t.unref();
      this.expiryTimers.set(socket, t);
    }
  }

  async handleConnection(socket: WsSocket): Promise<void> {
    const { userId, teamId, role } = socket.data;
    if (!userId) return;
    const rooms = [WS_ROOMS.user(userId)];
    if (teamId) rooms.push(WS_ROOMS.team(teamId));
    if (role === 'ADMIN') rooms.push(WS_ROOMS.admins);
    await socket.join(rooms);
    try {
      if (await this.presence.touch(userId)) await this.announcePresence(userId, true, teamId);
      if (teamId) await this.sendTeamPresence(socket, teamId);
    } catch (err) {
      this.logger.warn({ err: String(err) }, 'Presence update failed');
    }
  }

  async handleDisconnect(socket: WsSocket): Promise<void> {
    const t = this.expiryTimers.get(socket);
    if (t) clearTimeout(t);
    const { userId } = socket.data;
    if (!userId || !this.ns) return;
    try {
      // Other tabs/devices (on any replica) keep the user online.
      const remaining = await this.ns.in(WS_ROOMS.user(userId)).fetchSockets();
      if (remaining.length === 0 && (await this.presence.leave(userId))) {
        await this.announcePresence(userId, false);
      }
    } catch (err) {
      this.logger.warn({ err: String(err) }, 'Presence update failed');
    }
  }

  // ---- Presence -------------------------------------------------------------------------------

  private async announcePresence(
    userId: string,
    online: boolean,
    teamId?: string | null,
  ): Promise<void> {
    const team = teamId === undefined ? (await this.memberships.find(userId))?.teamId : teamId;
    if (team) this.realtime.toTeam(team, 'team:presence', { userId, online });
  }

  /** Initial snapshot for a fresh socket: who on the team is online right now. */
  private async sendTeamPresence(socket: WsSocket, teamId: string): Promise<void> {
    const members = await this.prisma.teamMember.findMany({
      where: { teamId },
      select: { userId: true },
    });
    const online = await this.presence.online(members.map((m) => m.userId));
    for (const m of members)
      socket.emit('team:presence', { userId: m.userId, online: online.has(m.userId) });
  }

  async sweepPresence(): Promise<void> {
    try {
      for (const userId of await this.presence.sweep()) await this.announcePresence(userId, false);
    } catch (err) {
      this.logger.warn({ err: String(err) }, 'Presence sweep failed');
    }
  }

  // ---- Client events --------------------------------------------------------------------------

  private allow(socket: WsSocket): boolean {
    const now = Date.now();
    const b = this.budgets.get(socket);
    if (!b || now >= b.resetAt) {
      this.budgets.set(socket, { count: 1, resetAt: now + EVENT_BUDGET.windowMs });
      return true;
    }
    b.count += 1;
    return b.count <= EVENT_BUDGET.max;
  }

  @SubscribeMessage('scoreboard:subscribe')
  async subscribeScoreboard(@ConnectedSocket() socket: WsSocket): Promise<WsAck> {
    if (!this.allow(socket)) return { ok: false, error: 'RATE_LIMITED' };
    await socket.join(WS_ROOMS.scoreboard);
    // Send the current state right away so the client does not wait for the next solve.
    const [board, status] = await Promise.all([this.scoring.board(), this.ctf.status()]);
    socket.emit('scoreboard:update', { top: toScoreRows(board), frozen: status.frozen });
    return { ok: true };
  }

  @SubscribeMessage('scoreboard:unsubscribe')
  async unsubscribeScoreboard(@ConnectedSocket() socket: WsSocket): Promise<WsAck> {
    if (!this.allow(socket)) return { ok: false, error: 'RATE_LIMITED' };
    await socket.leave(WS_ROOMS.scoreboard);
    return { ok: true };
  }

  @SubscribeMessage('presence:ping')
  async ping(@ConnectedSocket() socket: WsSocket): Promise<WsAck> {
    if (!this.allow(socket)) return { ok: false, error: 'RATE_LIMITED' };
    const { userId } = socket.data;
    if (!userId) return { ok: false, error: 'UNAUTHORIZED' };
    if (await this.presence.touch(userId)) await this.announcePresence(userId, true);
    return { ok: true };
  }
}
