import { Injectable, Logger, type OnModuleDestroy } from '@nestjs/common';
import {
  type ClientToServerEvents,
  type ServerToClientEvents,
  type SessionRevokedReason,
  type SocketData,
  WS_ROOMS,
} from '@flaghub/shared';
import type { Namespace } from 'socket.io';

export type WsNamespace = Namespace<
  ClientToServerEvents,
  ServerToClientEvents,
  Record<string, never>,
  SocketData
>;
export type WsEvent = keyof ServerToClientEvents;
export type WsPayload<E extends WsEvent> = Parameters<ServerToClientEvents[E]>[0];

/** Time for `session:revoked` to reach the client before its sockets are cut. */
const REVOKE_GRACE_MS = 300;

/**
 * Fire-and-forget emitter used by domain services (§11). Emits go through the Socket.IO Redis
 * adapter, so they reach sockets on every API replica. Until the gateway attaches (unit tests, or
 * scripts that boot no HTTP server) every call is a no-op. Emitting never throws into business
 * logic: the DB write already happened and clients refetch on reconnect.
 */
@Injectable()
export class RealtimeService implements OnModuleDestroy {
  private readonly logger = new Logger(RealtimeService.name);
  private ns: WsNamespace | null = null;
  private readonly timers = new Set<NodeJS.Timeout>();

  attach(ns: WsNamespace): void {
    this.ns = ns;
  }

  get attached(): boolean {
    return this.ns !== null;
  }

  onModuleDestroy(): void {
    for (const t of this.timers) clearTimeout(t);
    this.timers.clear();
    this.ns = null;
  }

  private emit<E extends WsEvent>(room: string | string[] | null, event: E, payload: WsPayload<E>) {
    if (!this.ns) return;
    try {
      const target = room === null ? this.ns : this.ns.to(room);
      // socket.io's typed emit does not narrow through the generic; the payload is checked above.
      (target.emit as (e: string, p: unknown) => boolean)(event, payload);
    } catch (err) {
      this.logger.warn({ err: String(err), event }, 'WebSocket emit failed');
    }
  }

  toUser<E extends WsEvent>(userId: string, event: E, payload: WsPayload<E>): void {
    this.emit(WS_ROOMS.user(userId), event, payload);
  }

  toUsers<E extends WsEvent>(userIds: string[], event: E, payload: WsPayload<E>): void {
    if (userIds.length) this.emit(userIds.map(WS_ROOMS.user), event, payload);
  }

  toTeam<E extends WsEvent>(teamId: string, event: E, payload: WsPayload<E>): void {
    this.emit(WS_ROOMS.team(teamId), event, payload);
  }

  toAdmins<E extends WsEvent>(event: E, payload: WsPayload<E>): void {
    this.emit(WS_ROOMS.admins, event, payload);
  }

  toScoreboard<E extends WsEvent>(event: E, payload: WsPayload<E>): void {
    this.emit(WS_ROOMS.scoreboard, event, payload);
  }

  /** Everyone connected, guests included. */
  toAll<E extends WsEvent>(event: E, payload: WsPayload<E>): void {
    this.emit(null, event, payload);
  }

  private async safely(what: string, fn: (ns: WsNamespace) => Promise<void> | void): Promise<void> {
    if (!this.ns) return;
    try {
      await fn(this.ns);
    } catch (err) {
      this.logger.warn({ err: String(err) }, `WebSocket ${what} failed`);
    }
  }

  /** Moves the user's open sockets (on any replica) into their new team room. */
  joinTeam(userId: string, teamId: string): Promise<void> {
    return this.safely('room join', (ns) =>
      ns.in(WS_ROOMS.user(userId)).socketsJoin(WS_ROOMS.team(teamId)),
    );
  }

  leaveTeam(userId: string, teamId: string): Promise<void> {
    return this.safely('room leave', (ns) =>
      ns.in(WS_ROOMS.user(userId)).socketsLeave(WS_ROOMS.team(teamId)),
    );
  }

  /** The team was deleted: empty its room. */
  disbandTeam(teamId: string): Promise<void> {
    return this.safely('room disband', (ns) =>
      ns.in(WS_ROOMS.team(teamId)).socketsLeave(WS_ROOMS.team(teamId)),
    );
  }

  /**
   * Access tokens of this user are no longer valid: tell the client why, then disconnect its
   * sockets so nothing more is delivered on the old session (§11, ban → logged out within 2 s).
   */
  revokeSessions(userId: string, reason: SessionRevokedReason): void {
    if (!this.ns) return;
    this.toUser(userId, 'session:revoked', { reason });
    const t = setTimeout(() => {
      this.timers.delete(t);
      void this.safely('disconnect', (ns) => ns.in(WS_ROOMS.user(userId)).disconnectSockets(true));
    }, REVOKE_GRACE_MS);
    t.unref();
    this.timers.add(t);
  }
}
