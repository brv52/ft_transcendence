import { Inject, Injectable, Logger, type OnModuleDestroy } from '@nestjs/common';
import { type ScoreRow, WS_SCOREBOARD_TOP, type GraphSeries } from '@flaghub/shared';
import type Redis from 'ioredis';
import { fileUrl } from '../auth/user.mapper';
import { CtfConfigService } from '../ctf/ctf-config.service';
import { PrismaService } from '../prisma/prisma.service';
import { RealtimeService } from '../realtime/realtime.service';
import { REDIS } from '../redis/redis.module';
import {
  type BoardInput,
  type BoardRow,
  challengeStats,
  computeBoard,
  computeGraph,
} from './board';

const CACHE_TTL_SEC = 60;
/** `scoreboard:update` at most once per second across all replicas (§11). */
const BROADCAST_INTERVAL_MS = 1000;
const BROADCAST_GATE = 'ws:scoreboard:gate';
const SCORED_STATES = ['PUBLISHED', 'ARCHIVED'] as const;

export type PublicBoardRow = Omit<BoardRow, 'team' | 'lastSolveAt'> & {
  team: { id: string; name: string; slug: string; avatarUrl: string | null };
  lastSolveAt: string | null;
};

/**
 * Scoreboard (§12.1): computed from the database, cached in Redis and invalidated on solve, hint
 * unlock, challenge state change or admin edit. Public reads respect the scoreboard freeze.
 */
@Injectable()
export class ScoringService implements OnModuleDestroy {
  private readonly logger = new Logger(ScoringService.name);
  private broadcastTimer: NodeJS.Timeout | null = null;
  private readonly inflight = new Map<string, Promise<unknown>>();
  // Bumped by invalidate(): fills started before it must not be stored.
  private generation = 0;

  constructor(
    private readonly prisma: PrismaService,
    private readonly ctf: CtfConfigService,
    @Inject(REDIS) private readonly redis: Redis,
    private readonly realtime: RealtimeService,
  ) {}

  onModuleDestroy(): void {
    if (this.broadcastTimer) clearTimeout(this.broadcastTimer);
    this.broadcastTimer = null;
  }

  /** Loads everything the board needs, optionally only up to `cutoff` (freeze). */
  async load(cutoff: Date | null): Promise<BoardInput> {
    const at = cutoff ? { lte: cutoff } : undefined;
    const [challenges, solves, unlocks, teams] = await Promise.all([
      this.prisma.challengeFlag.findMany({
        where: { challenge: { state: { in: [...SCORED_STATES] } } },
        select: {
          id: true,
          challengeId: true,
          scoringType: true,
          initialValue: true,
          minimumValue: true,
          decay: true,
        },
      }),
      this.prisma.solve.findMany({
        where: { createdAt: at, challenge: { state: { in: [...SCORED_STATES] } } },
        select: {
          challengeFlagId: true,
          challengeId: true,
          teamId: true,
          createdAt: true,
          user: { select: { role: true } },
        },
      }),
      this.prisma.hintUnlock.findMany({
        where: { createdAt: at },
        select: { teamId: true, createdAt: true, hint: { select: { cost: true } } },
      }),
      this.prisma.team.findMany({
        select: { id: true, name: true, slug: true, avatarFileId: true },
      }),
    ]);
    return {
      flags: challenges,
      solves: solves.map((s) => ({
        flagId: s.challengeFlagId,
        challengeId: s.challengeId,
        teamId: s.teamId,
        createdAt: s.createdAt,
        byAdmin: s.user.role === 'ADMIN',
      })),
      unlocks: unlocks.map((u) => ({
        teamId: u.teamId,
        cost: u.hint.cost,
        createdAt: u.createdAt,
      })),
      teams,
    };
  }

  /**
   * Redis read-through cache. Misses are single-flight per key in this process (a burst after an
   * invalidation computes once), and a value computed across an invalidation is returned but not
   * stored, so the cache never holds pre-solve data.
   */
  private async cached<T>(key: string, compute: () => Promise<T>): Promise<T> {
    try {
      const hit = await this.redis.get(key);
      if (hit) return JSON.parse(hit) as T;
    } catch (err) {
      this.logger.warn({ err }, 'Scoreboard cache read failed');
    }
    const running = this.inflight.get(key) as Promise<T> | undefined;
    if (running) return running;
    const generation = this.generation;
    const fill = (async () => {
      const value = await compute();
      if (generation === this.generation)
        await this.redis
          .set(key, JSON.stringify(value), 'EX', CACHE_TTL_SEC)
          .catch(() => undefined);
      return value;
    })().finally(() => this.inflight.delete(key));
    this.inflight.set(key, fill);
    return fill;
  }

  /** `live` bypasses the freeze (admins only; enforced by the controller). */
  async board(live = false): Promise<PublicBoardRow[]> {
    const cutoff = live ? null : await this.ctf.publicCutoff();
    const key = `scoreboard:v:${cutoff ? `frozen:${cutoff.getTime()}` : 'live'}`;
    return this.cached(key, async () =>
      computeBoard(await this.load(cutoff)).map((r) => ({
        ...r,
        team: {
          id: r.team.id,
          name: r.team.name,
          slug: r.team.slug,
          avatarUrl: fileUrl(r.team.avatarFileId),
        },
        lastSolveAt: r.lastSolveAt?.toISOString() ?? null,
      })),
    );
  }

  async graph(top: number, live = false): Promise<GraphSeries[]> {
    const cutoff = live ? null : await this.ctf.publicCutoff();
    const key = `scoreboard:v:graph:${top}:${cutoff ? `frozen:${cutoff.getTime()}` : 'live'}`;
    return this.cached(key, async () => {
      const input = await this.load(cutoff);
      const ids = computeBoard(input)
        .filter((r) => r.solves > 0 || r.score !== 0)
        .slice(0, top)
        .map((r) => r.team.id);
      return computeGraph(input, ids);
    });
  }

  /**
   * Per challenge {solves (completions), value (Σ flags), flags (per-flag {solves, value})}; `live`
   * bypasses the freeze, the public cutoff is for display.
   */
  async challengeStats(live: boolean) {
    const cutoff = live ? null : await this.ctf.publicCutoff();
    return challengeStats(await this.load(cutoff));
  }

  async teamRow(teamId: string): Promise<PublicBoardRow | null> {
    return (await this.board()).find((r) => r.team.id === teamId) ?? null;
  }

  async invalidate(): Promise<void> {
    this.generation += 1;
    try {
      const keys = await this.redis.keys('scoreboard:v:*');
      if (keys.length) await this.redis.del(...keys);
    } catch (err) {
      this.logger.warn({ err }, 'Scoreboard cache invalidation failed');
    }
    this.scheduleBroadcast();
  }

  /** Trailing debounce: changes within the interval collapse into one fresh broadcast. */
  private scheduleBroadcast(delayMs = BROADCAST_INTERVAL_MS): void {
    if (!this.realtime.attached || this.broadcastTimer) return;
    this.broadcastTimer = setTimeout(() => void this.broadcast(), delayMs);
    this.broadcastTimer.unref();
  }

  async broadcast(): Promise<void> {
    this.broadcastTimer = null;
    try {
      // Another replica broadcast less than a second ago: go again once its window closes, so the
      // last change is still delivered (the board is computed at send time).
      if ((await this.redis.set(BROADCAST_GATE, '1', 'PX', BROADCAST_INTERVAL_MS, 'NX')) !== 'OK') {
        this.scheduleBroadcast(Math.max(await this.redis.pttl(BROADCAST_GATE), 50));
        return;
      }
      const [board, status] = await Promise.all([this.board(), this.ctf.status()]);
      this.realtime.toScoreboard('scoreboard:update', {
        top: toScoreRows(board),
        frozen: status.frozen,
      });
    } catch (err) {
      this.logger.warn({ err: String(err) }, 'Scoreboard broadcast failed');
    }
  }
}

/** The public board in the WS contract shape. */
export function toScoreRows(board: PublicBoardRow[], top = WS_SCOREBOARD_TOP): ScoreRow[] {
  return board.slice(0, top).map((r) => ({
    rank: r.rank,
    team: r.team,
    score: r.score,
    solves: r.solves,
    lastSolveAt: r.lastSolveAt,
  }));
}
