import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import {
  type CtfConfigUpdateDto,
  type CtfStatus,
  ctfPhase,
  isCtfRunning,
  isScoreboardFrozen,
  TEAM,
} from '@flaghub/shared';
import type { CtfConfig } from '@prisma/client';
import { AuditService } from '../audit/audit.service';
import type { AuthUser } from '../auth/auth.types';
import { AppException } from '../common/errors/app.exception';
import { APP_CONFIG } from '../config/config.module';
import type { AppConfig } from '../config/config.schema';
import { PrismaService } from '../prisma/prisma.service';

export type CtfConfigView = Pick<
  CtfConfig,
  'name' | 'startsAt' | 'endsAt' | 'freezeAt' | 'registrationOpen' | 'maxTeamSize'
>;

/** Single-row CTF configuration (id = 1) with open defaults when not seeded. */
@Injectable()
export class CtfConfigService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  async get(): Promise<CtfConfigView> {
    const row = await this.prisma.ctfConfig.findUnique({ where: { id: 1 } });
    return (
      row ?? {
        name: this.config.CTF_NAME,
        startsAt: null,
        endsAt: null,
        freezeAt: null,
        registrationOpen: true,
        maxTeamSize: TEAM.defaultMaxSize,
      }
    );
  }

  async status(now = new Date()): Promise<CtfStatus> {
    const c = await this.get();
    return {
      ...c,
      startsAt: c.startsAt?.toISOString() ?? null,
      endsAt: c.endsAt?.toISOString() ?? null,
      freezeAt: c.freezeAt?.toISOString() ?? null,
      phase: ctfPhase(c, now),
      frozen: isScoreboardFrozen(c, now),
    };
  }

  /** Throws 403 CTF_NOT_RUNNING outside the competition window. */
  async assertRunning(now = new Date()): Promise<void> {
    const c = await this.get();
    if (!isCtfRunning(c, now)) {
      const phase = ctfPhase(c, now);
      throw new AppException(
        HttpStatus.FORBIDDEN,
        'CTF_NOT_RUNNING',
        phase === 'NOT_STARTED' ? 'The CTF has not started yet' : 'The CTF is over',
        { phase },
      );
    }
  }

  /** Cut-off for public score computations (null = live). */
  async publicCutoff(now = new Date()): Promise<Date | null> {
    const c = await this.get();
    return isScoreboardFrozen(c, now) ? c.freezeAt : null;
  }

  async update(dto: CtfConfigUpdateDto, actor: AuthUser) {
    const current = await this.get();
    const merged = { ...current, ...dto };
    // Cross-field rules against the merged state (a patch may set only one bound).
    if (merged.startsAt && merged.endsAt && merged.startsAt >= merged.endsAt) {
      throw AppException.badRequest('endsAt must be after startsAt', [
        { path: ['endsAt'], message: 'Must be after startsAt' },
      ]);
    }
    if (
      merged.freezeAt &&
      ((merged.startsAt && merged.freezeAt < merged.startsAt) ||
        (merged.endsAt && merged.freezeAt > merged.endsAt))
    ) {
      throw AppException.badRequest('freezeAt must be inside the CTF window', [
        { path: ['freezeAt'], message: 'Must be inside the CTF window' },
      ]);
    }
    await this.prisma.ctfConfig.upsert({
      where: { id: 1 },
      create: { id: 1, ...merged },
      update: dto,
    });
    await this.audit.log({
      actorId: actor.id,
      action: 'CTF_CONFIG_UPDATE',
      targetType: 'CtfConfig',
      targetId: '1',
      meta: { fields: Object.keys(dto) },
    });
    return this.status();
  }
}
