import { Inject, Injectable, Logger } from '@nestjs/common';
import type Redis from 'ioredis';
import { fileUrl } from '../auth/user.mapper';
import { CtfConfigService } from '../ctf/ctf-config.service';
import { PrismaService } from '../prisma/prisma.service';
import { REDIS } from '../redis/redis.module';
import {
  type BoardInput,
  type BoardRow,
  challengeStats,
  computeBoard,
  computeGraph,
} from './board';

const CACHE_TTL_SEC = 60;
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
export class ScoringService {
  private readonly logger = new Logger(ScoringService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly ctf: CtfConfigService,
    @Inject(REDIS) private readonly redis: Redis,
  ) {}

  /** Loads everything the board needs, optionally only up to `cutoff` (freeze). */
  async load(cutoff: Date | null): Promise<BoardInput> {
    const at = cutoff ? { lte: cutoff } : undefined;
    const [challenges, solves, unlocks, teams] = await Promise.all([
      this.prisma.challenge.findMany({
        where: { state: { in: [...SCORED_STATES] } },
        select: {
          id: true,
          scoringType: true,
          initialValue: true,
          minimumValue: true,
          decay: true,
        },
      }),
      this.prisma.solve.findMany({
        where: { createdAt: at, challenge: { state: { in: [...SCORED_STATES] } } },
        select: {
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
      challenges,
      solves: solves.map((s) => ({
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

  private async cached<T>(key: string, compute: () => Promise<T>): Promise<T> {
    try {
      const hit = await this.redis.get(key);
      if (hit) return JSON.parse(hit) as T;
    } catch (err) {
      this.logger.warn({ err }, 'Scoreboard cache read failed');
    }
    const value = await compute();
    await this.redis.set(key, JSON.stringify(value), 'EX', CACHE_TTL_SEC).catch(() => undefined);
    return value;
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

  async graph(top: number, live = false) {
    const cutoff = live ? null : await this.ctf.publicCutoff();
    const input = await this.load(cutoff);
    const ids = computeBoard(input)
      .filter((r) => r.solves > 0 || r.score !== 0)
      .slice(0, top)
      .map((r) => r.team.id);
    return computeGraph(input, ids);
  }

  /** Per-challenge {solves, value}; `live` for scoring a new solve, public cutoff for display. */
  async challengeStats(live: boolean) {
    const cutoff = live ? null : await this.ctf.publicCutoff();
    return challengeStats(await this.load(cutoff));
  }

  async teamRow(teamId: string): Promise<PublicBoardRow | null> {
    return (await this.board()).find((r) => r.team.id === teamId) ?? null;
  }

  async invalidate(): Promise<void> {
    try {
      const keys = await this.redis.keys('scoreboard:v:*');
      if (keys.length) await this.redis.del(...keys);
    } catch (err) {
      this.logger.warn({ err }, 'Scoreboard cache invalidation failed');
    }
  }
}
