import { readFile, stat } from 'node:fs/promises';
import { join } from 'node:path';
import {
  Inject,
  Injectable,
  Logger,
  type OnModuleDestroy,
  type OnModuleInit,
} from '@nestjs/common';
import {
  CHALLENGE,
  CHECK_OUTPUT_MAX,
  CHECKER_TEAM_ID,
  type ChallengeCheckView,
  type CheckJob,
  type CheckJobResult,
  checkJobId,
} from '@flaghub/shared';
import type { ChallengeCheck, ChallengeFlag, CheckStatus } from '@prisma/client';
import type { Queue, QueueEvents } from 'bullmq';
import { AuditService } from '../audit/audit.service';
import type { AuthUser } from '../auth/auth.types';
import { AppException } from '../common/errors/app.exception';
import { APP_CONFIG } from '../config/config.module';
import type { AppConfig } from '../config/config.schema';
import { CHECK_QUEUE, CHECK_QUEUE_EVENTS } from '../orchestrator/orchestrator-rpc.service';
import { PrismaService } from '../prisma/prisma.service';
import { isUniqueViolation } from '../prisma/transactions';
import { RealtimeService } from '../realtime/realtime.service';
import { AuthorChallengesService } from './author-challenges.service';
import { deployOf, hasDeployment } from './deployment';
import { type FlagChallenge, FlagService } from './flag.service';

const SWEEP_INTERVAL_MS = 30_000;
/** Queue wait + deploy + teardown on top of the solver timeout. */
const CHECK_GRACE_SEC = 180;
const CHECK_HISTORY = 20;

/** Candidate flags in solver output: `PREFIX{...}` tokens, plus every trimmed line. */
export function outputCandidates(output: string): string[] {
  const tokens = output.match(/[A-Za-z0-9_]{1,32}\{[^{}\s]{1,200}\}/g) ?? [];
  const lines = output
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l.length > 0 && l.length <= 256);
  return [...new Set([...tokens, ...lines])];
}

/**
 * The solver passes when every flag of the challenge is found in its output, validated exactly
 * like a submission of the checker team.
 */
export function checkVerdict(
  flags: FlagService,
  ch: FlagChallenge,
  rules: readonly ChallengeFlag[],
  result: Pick<CheckJobResult, 'status' | 'output' | 'exitCode'>,
): { status: CheckStatus; missing: string[] } {
  if (result.status === 'ERROR') return { status: 'ERROR', missing: rules.map((r) => r.name) };
  const candidates = outputCandidates(result.output);
  const missing = rules
    .filter((r) => !candidates.some((c) => flags.matches(ch, r, c, CHECKER_TEAM_ID)))
    .map((r) => r.name);
  return { status: missing.length === 0 ? 'PASSED' : 'FAILED', missing };
}

export const toCheckView = (
  c: ChallengeCheck & { requestedBy: { id: string; username: string } | null },
): ChallengeCheckView => ({
  id: c.id,
  challengeId: c.challengeId,
  status: c.status,
  output: c.output,
  exitCode: c.exitCode,
  durationMs: c.durationMs,
  requestedBy: c.requestedBy,
  createdAt: c.createdAt.toISOString(),
  finishedAt: c.finishedAt?.toISOString() ?? null,
});

/**
 * Solvability checker, API side (§13.9): a throwaway deployment with the checker team's flags,
 * `solve.py` run from an attackbox by the orchestrator (queue `checks`, one at a time).
 */
@Injectable()
export class ChecksService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(ChecksService.name);
  private sweepTimer: NodeJS.Timeout | null = null;

  constructor(
    private readonly prisma: PrismaService,
    private readonly author: AuthorChallengesService,
    private readonly flags: FlagService,
    private readonly audit: AuditService,
    private readonly realtime: RealtimeService,
    @Inject(CHECK_QUEUE) private readonly queue: Queue,
    @Inject(CHECK_QUEUE_EVENTS) private readonly events: QueueEvents,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  onModuleInit(): void {
    this.events.on(
      'completed',
      ({ jobId, returnvalue }) => void this.safe(() => this.onCompleted(jobId, returnvalue)),
    );
    this.events.on(
      'failed',
      ({ jobId, failedReason }) => void this.safe(() => this.onFailed(jobId, failedReason)),
    );
    this.sweepTimer = setInterval(() => void this.safe(() => this.sweep()), SWEEP_INTERVAL_MS);
    this.sweepTimer.unref();
  }

  onModuleDestroy(): void {
    if (this.sweepTimer) clearInterval(this.sweepTimer);
  }

  private async safe(fn: () => Promise<void>): Promise<void> {
    try {
      await fn();
    } catch (err) {
      this.logger.error({ err: String(err) }, 'Check sync failed');
    }
  }

  private async solver(slug: string): Promise<Buffer> {
    const path = join(this.config.CHALLENGES_DIR, slug, 'solve.py');
    const s = await stat(path).catch(() => null);
    if (!s?.isFile()) throw AppException.badRequest('This challenge has no solve.py');
    if (s.size > CHALLENGE.maxSolverBytes)
      throw AppException.badRequest(`solve.py is larger than ${CHALLENGE.maxSolverBytes} bytes`);
    return readFile(path);
  }

  async run(challengeId: string, user: AuthUser): Promise<{ checkId: string }> {
    const c = await this.author.manageable(challengeId, user);
    const deploy = deployOf(c);
    if (!hasDeployment(deploy))
      throw AppException.badRequest('Only challenges with a deployment can be checked');
    const solver = await this.solver(c.slug);
    if (await this.prisma.challengeCheck.findFirst({ where: { challengeId, status: 'RUNNING' } }))
      throw AppException.conflict('A check of this challenge is already running');
    let check: ChallengeCheck;
    try {
      check = await this.prisma.challengeCheck.create({
        data: { challengeId, requestedById: user.id, status: 'RUNNING' },
      });
    } catch (err) {
      if (isUniqueViolation(err)) throw AppException.conflict('A check is already running');
      throw err;
    }
    const job: CheckJob = {
      kind: 'check',
      checkId: check.id,
      challengeId,
      slug: c.slug,
      deploy,
      env: this.flags.flagEnv(c, c.flags, CHECKER_TEAM_ID),
      // EXPECTED_FLAGS for solve.py: dynamic flags only (static ones exist here only as hashes).
      expected: Object.fromEntries(
        c.flags
          .filter((f) => f.type === 'DYNAMIC')
          .map((f) => [f.name, this.flags.dynamicFlag(c, f.name, CHECKER_TEAM_ID)]),
      ),
      solver: solver.toString('base64'),
      timeoutSec: this.config.CHECKER_TIMEOUT,
    };
    try {
      await this.queue.add('check', job, {
        jobId: checkJobId(check.id),
        attempts: 1,
        removeOnComplete: { age: 3600 },
        removeOnFail: { age: 24 * 3600 },
      });
    } catch (err) {
      await this.finish(check.id, { status: 'ERROR', output: 'QUEUE_UNAVAILABLE' });
      throw err;
    }
    await this.audit.log({
      actorId: user.id,
      action: 'CHALLENGE_CHECK',
      targetType: 'Challenge',
      targetId: challengeId,
      meta: { checkId: check.id },
    });
    this.emit(check);
    return { checkId: check.id };
  }

  async list(challengeId: string, user: AuthUser): Promise<ChallengeCheckView[]> {
    await this.author.manageable(challengeId, user);
    const rows = await this.prisma.challengeCheck.findMany({
      where: { challengeId },
      include: { requestedBy: { select: { id: true, username: true } } },
      orderBy: { createdAt: 'desc' },
      take: CHECK_HISTORY,
    });
    return rows.map(toCheckView);
  }

  private emit(c: ChallengeCheck): void {
    if (!c.requestedById) return;
    this.realtime.toUser(c.requestedById, 'check:status', {
      checkId: c.id,
      challengeId: c.challengeId,
      status: c.status,
      ...(c.durationMs !== null ? { durationMs: c.durationMs } : {}),
    });
  }

  /** RUNNING → final status, once (replays are no-ops). */
  async finish(
    checkId: string,
    r: {
      status: CheckStatus;
      output: string;
      exitCode?: number | null;
      durationMs?: number | null;
    },
  ): Promise<void> {
    const moved = await this.prisma.challengeCheck.updateMany({
      where: { id: checkId, status: 'RUNNING' },
      data: {
        status: r.status,
        output: r.output.slice(0, CHECK_OUTPUT_MAX),
        exitCode: r.exitCode ?? null,
        durationMs: r.durationMs ?? null,
        finishedAt: new Date(),
      },
    });
    if (!moved.count) return;
    const row = await this.prisma.challengeCheck.findUnique({ where: { id: checkId } });
    if (row) this.emit(row);
  }

  private static checkId(jobId: string): string | null {
    const m = /^check-([0-9a-f-]{36})$/.exec(jobId);
    return m ? m[1]! : null;
  }

  async onCompleted(jobId: string, returnvalue: unknown): Promise<void> {
    const checkId = ChecksService.checkId(jobId);
    if (!checkId) return;
    const result = (
      typeof returnvalue === 'string' ? JSON.parse(returnvalue) : returnvalue
    ) as CheckJobResult;
    const check = await this.prisma.challengeCheck.findUnique({
      where: { id: checkId },
      include: { challenge: { include: { flags: true } } },
    });
    if (!check || check.status !== 'RUNNING') return;
    const output = typeof result?.output === 'string' ? result.output : '';
    const verdict = checkVerdict(this.flags, check.challenge, check.challenge.flags, {
      status: result?.status ?? 'ERROR',
      output,
      exitCode: result?.exitCode ?? null,
    });
    const note =
      verdict.status === 'FAILED'
        ? `\n[flaghub] flags not found in the output: ${verdict.missing.join(', ')}\n`
        : '';
    await this.finish(checkId, {
      status: verdict.status,
      output: output.slice(0, CHECK_OUTPUT_MAX - note.length) + note,
      exitCode: result?.exitCode ?? null,
      durationMs: result?.durationMs ?? null,
    });
  }

  async onFailed(jobId: string, failedReason: string | undefined): Promise<void> {
    const checkId = ChecksService.checkId(jobId);
    if (!checkId) return;
    await this.finish(checkId, {
      status: 'ERROR',
      output: (failedReason ?? 'CHECK_FAILED').slice(0, 2000),
    });
  }

  /** RUNNING checks with no result well past their timeout (orchestrator down) → ERROR. */
  async sweep(): Promise<void> {
    const cutoff = new Date(Date.now() - (this.config.CHECKER_TIMEOUT + CHECK_GRACE_SEC) * 1000);
    const stale = await this.prisma.challengeCheck.findMany({
      where: { status: 'RUNNING', createdAt: { lt: cutoff } },
      select: { id: true },
    });
    for (const s of stale) {
      const job = await this.queue.getJob(checkJobId(s.id));
      const state = job ? await job.getState() : 'missing';
      if (state === 'completed') await this.onCompleted(job!.id!, job!.returnvalue);
      else if (state === 'failed') await this.onFailed(job!.id!, job!.failedReason);
      else {
        await job?.remove().catch(() => undefined);
        await this.finish(s.id, { status: 'ERROR', output: 'CHECK_TIMEOUT' });
      }
    }
  }
}
