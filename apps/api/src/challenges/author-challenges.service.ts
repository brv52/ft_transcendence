import { Injectable } from '@nestjs/common';
import {
  canTransition,
  type AuthorChallengeView,
  type ChallengePatchDto,
  type ChallengeUpsertDto,
  type HintUpsertDto,
} from '@flaghub/shared';
import type { Challenge, ChallengeState, Prisma } from '@prisma/client';
import { AuditService } from '../audit/audit.service';
import type { AuthUser } from '../auth/auth.types';
import { fileUrl } from '../auth/user.mapper';
import { AppException } from '../common/errors/app.exception';
import { NotificationsService } from '../notifications/notifications.service';
import { PrismaService } from '../prisma/prisma.service';
import { isUniqueViolation } from '../prisma/transactions';
import { ScoringService } from '../scoring/scoring.service';
import { FlagService, isValidFlagRegex } from './flag.service';

const SCORED: ChallengeState[] = ['PUBLISHED', 'ARCHIVED'];
const AUTHOR_EDITABLE: ChallengeState[] = ['DRAFT', 'REVIEW'];

type FullChallenge = Challenge & {
  category: { id: string; slug: string; name: string };
  author: { id: string; username: string } | null;
  hints: { id: string; content: string; cost: number; order: number }[];
  files: {
    file: { id: string; originalName: string; size: number; mime: string; sha256: string };
  }[];
};

const fullInclude = {
  category: { select: { id: true, slug: true, name: true } },
  author: { select: { id: true, username: true } },
  hints: { orderBy: [{ order: 'asc' }, { id: 'asc' }] },
  files: { include: { file: true } },
} satisfies Prisma.ChallengeInclude;

/** Author/admin view: full configuration, but the static flag only as "set". */
export function toAuthorView(c: FullChallenge): AuthorChallengeView {
  return {
    id: c.id,
    slug: c.slug,
    title: c.title,
    description: c.description,
    category: c.category,
    difficulty: c.difficulty,
    state: c.state,
    author: c.author,
    scoringType: c.scoringType,
    initialValue: c.initialValue,
    minimumValue: c.minimumValue,
    decay: c.decay,
    flagType: c.flagType,
    flagSet: c.flagType === 'STATIC' ? !!c.flagHash : true,
    flagRegex: c.flagRegex,
    flagPrefix: c.flagPrefix,
    instanceType: c.instanceType,
    imageName: c.imageName,
    internalPort: c.internalPort,
    instanceTtlSec: c.instanceTtlSec,
    readonlyRootfs: c.readonlyRootfs,
    hints: c.hints.map((h) => ({ id: h.id, content: h.content, cost: h.cost, order: h.order })),
    files: c.files.map(({ file: f }) => ({
      id: f.id,
      name: f.originalName,
      size: f.size,
      mime: f.mime,
      sha256: f.sha256,
      url: fileUrl(f.id),
    })),
    publishedAt: c.publishedAt?.toISOString() ?? null,
    createdAt: c.createdAt.toISOString(),
    updatedAt: c.updatedAt.toISOString(),
  };
}

type FlagFields = Pick<
  Challenge,
  'flagType' | 'flagHash' | 'flagRegex' | 'instanceType' | 'imageName' | 'internalPort'
> & {
  initialValue: number;
  minimumValue: number;
};

/**
 * Challenge authoring (§10.3): authors own DRAFT/REVIEW challenges; admins manage every state.
 * Non-owners get 404 so challenge ids of others cannot be probed.
 */
@Injectable()
export class AuthorChallengesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly flags: FlagService,
    private readonly scoring: ScoringService,
    private readonly audit: AuditService,
    private readonly notifications: NotificationsService,
  ) {}

  private async load(id: string): Promise<FullChallenge> {
    const c = await this.prisma.challenge.findUnique({ where: { id }, include: fullInclude });
    if (!c) throw AppException.notFound('Challenge not found');
    return c;
  }

  /** Loads a challenge the user may manage; `edit` additionally enforces author-editable states. */
  async manageable(id: string, user: AuthUser, edit = false): Promise<FullChallenge> {
    const c = await this.load(id);
    if (user.role === 'ADMIN') return c;
    if (c.authorId !== user.id) throw AppException.notFound('Challenge not found');
    if (edit && !AUTHOR_EDITABLE.includes(c.state)) {
      throw AppException.forbidden(
        `Challenges in state ${c.state} can only be changed by an admin`,
      );
    }
    return c;
  }

  private async assertCategory(categoryId: string): Promise<void> {
    if (!(await this.prisma.category.findUnique({ where: { id: categoryId } }))) {
      throw AppException.badRequest('Unknown category', [
        { path: ['categoryId'], message: 'Unknown category' },
      ]);
    }
  }

  private slugConflict(err: unknown): never {
    if (isUniqueViolation(err, 'slug')) {
      throw AppException.conflict('This slug is already used', [
        { path: ['slug'], message: 'Already used' },
      ]);
    }
    throw err;
  }

  /** Validates the merged state (a PATCH may change one field that breaks another). */
  private validateMerged(m: FlagFields): void {
    const issues: { path: string[]; message: string }[] = [];
    if (m.minimumValue > m.initialValue)
      issues.push({ path: ['minimumValue'], message: 'Must be ≤ initialValue' });
    if (m.flagType === 'STATIC' && !m.flagHash)
      issues.push({ path: ['flag'], message: 'Required for STATIC flags' });
    if (m.flagType === 'REGEX' && (!m.flagRegex || !isValidFlagRegex(m.flagRegex))) {
      issues.push({
        path: ['flagRegex'],
        message: 'Invalid or unsupported regular expression (RE2 syntax)',
      });
    }
    if (m.flagType === 'DYNAMIC' && m.instanceType === 'NONE') {
      issues.push({ path: ['instanceType'], message: 'DYNAMIC flags need an instance' });
    }
    if (m.instanceType !== 'NONE') {
      if (!m.imageName) issues.push({ path: ['imageName'], message: 'Required for instances' });
      if (!m.internalPort)
        issues.push({ path: ['internalPort'], message: 'Required for instances' });
    }
    if (issues.length) throw AppException.badRequest('Invalid challenge configuration', issues);
  }

  async listMine(user: AuthUser): Promise<AuthorChallengeView[]> {
    const rows = await this.prisma.challenge.findMany({
      where: user.role === 'ADMIN' ? {} : { authorId: user.id },
      include: fullInclude,
      orderBy: { updatedAt: 'desc' },
    });
    return rows.map(toAuthorView);
  }

  async get(id: string, user: AuthUser): Promise<AuthorChallengeView> {
    return toAuthorView(await this.manageable(id, user));
  }

  async create(dto: ChallengeUpsertDto, user: AuthUser) {
    await this.assertCategory(dto.categoryId);
    const { flag, flagRegex, ...rest } = dto;
    const data = {
      ...rest,
      flagHash: dto.flagType === 'STATIC' && flag ? this.flags.hashStatic(flag) : null,
      flagRegex: dto.flagType === 'REGEX' ? (flagRegex ?? null) : null,
      imageName: dto.instanceType === 'NONE' ? null : (dto.imageName ?? null),
      internalPort: dto.instanceType === 'NONE' ? null : (dto.internalPort ?? null),
    };
    this.validateMerged({ ...data, imageName: data.imageName, internalPort: data.internalPort });
    try {
      const c = await this.prisma.challenge.create({
        data: { ...data, state: 'DRAFT', authorId: user.id },
        include: fullInclude,
      });
      await this.audit.log({
        actorId: user.id,
        action: 'CHALLENGE_CREATE',
        targetType: 'Challenge',
        targetId: c.id,
      });
      return toAuthorView(c);
    } catch (err) {
      this.slugConflict(err);
    }
  }

  async update(id: string, dto: ChallengePatchDto, user: AuthUser) {
    const before = await this.manageable(id, user, true);
    if (dto.categoryId) await this.assertCategory(dto.categoryId);
    if (dto.slug && dto.slug !== before.slug && SCORED.includes(before.state)) {
      throw AppException.badRequest(
        'The slug of a published challenge cannot change (dynamic flags derive from it)',
      );
    }
    const { flag, flagRegex, ...rest } = dto;
    const flagType = dto.flagType ?? before.flagType;
    if (flag !== undefined && flagType !== 'STATIC') {
      throw AppException.badRequest('`flag` is only used with STATIC flags', [
        { path: ['flag'], message: 'Only for STATIC flags' },
      ]);
    }
    const data: Prisma.ChallengeUpdateInput = { ...rest };
    data.flagHash =
      flagType === 'STATIC'
        ? flag
          ? this.flags.hashStatic(flag)
          : before.flagType === 'STATIC'
            ? before.flagHash
            : null
        : null;
    data.flagRegex = flagType === 'REGEX' ? (flagRegex ?? before.flagRegex) : null;
    const instanceType = dto.instanceType ?? before.instanceType;
    if (instanceType === 'NONE') {
      data.imageName = null;
      data.internalPort = null;
    }
    const merged: FlagFields = {
      flagType,
      flagHash: data.flagHash as string | null,
      flagRegex: data.flagRegex as string | null,
      instanceType,
      imageName: instanceType === 'NONE' ? null : (dto.imageName ?? before.imageName),
      internalPort: instanceType === 'NONE' ? null : (dto.internalPort ?? before.internalPort),
      initialValue: dto.initialValue ?? before.initialValue,
      minimumValue: dto.minimumValue ?? before.minimumValue,
    };
    this.validateMerged(merged);
    try {
      const c = await this.prisma.challenge.update({ where: { id }, data, include: fullInclude });
      if (SCORED.includes(c.state)) await this.scoring.invalidate();
      await this.audit.log({
        actorId: user.id,
        action: 'CHALLENGE_UPDATE',
        targetType: 'Challenge',
        targetId: id,
        meta: { fields: Object.keys(dto).map((k) => (k === 'flag' ? 'flag(set)' : k)) },
      });
      return toAuthorView(c);
    } catch (err) {
      this.slugConflict(err);
    }
  }

  async submitForReview(id: string, user: AuthUser) {
    const c = await this.manageable(id, user);
    if (!canTransition('author', c.state, 'REVIEW')) {
      throw AppException.conflict(`Cannot submit a ${c.state} challenge for review`);
    }
    await this.prisma.challenge.update({ where: { id }, data: { state: 'REVIEW' } });
    const admins = await this.prisma.user.findMany({
      where: { role: 'ADMIN', bannedAt: null },
      select: { id: true },
    });
    await this.notifications.notifyMany(
      admins.map((a) => a.id).filter((a) => a !== user.id),
      'CHALLENGE_REVIEW',
      { challengeId: id, title: c.title, state: 'REVIEW' },
    );
    await this.audit.log({
      actorId: user.id,
      action: 'CHALLENGE_SUBMIT_REVIEW',
      targetType: 'Challenge',
      targetId: id,
    });
    return { state: 'REVIEW' as const };
  }

  /** Authors delete their own DRAFTs; admins delete anything (cascades solves). */
  async remove(id: string, user: AuthUser): Promise<void> {
    const c = await this.manageable(id, user);
    if (user.role !== 'ADMIN' && c.state !== 'DRAFT') {
      throw AppException.forbidden('Only DRAFT challenges can be deleted by their author');
    }
    await this.prisma.challenge.delete({ where: { id } });
    if (SCORED.includes(c.state)) await this.scoring.invalidate();
    await this.audit.log({
      actorId: user.id,
      action: 'CHALLENGE_DELETE',
      targetType: 'Challenge',
      targetId: id,
      meta: { slug: c.slug },
    });
  }

  /** POST /admin/challenges/:id/state */
  async setState(id: string, to: ChallengeState, admin: AuthUser) {
    const c = await this.load(id);
    if (c.state === to) return toAuthorView(c);
    if (!canTransition('admin', c.state, to))
      throw AppException.conflict(`Cannot move a challenge from ${c.state} to ${to}`);
    const updated = await this.prisma.challenge.update({
      where: { id },
      data: {
        state: to,
        ...(to === 'PUBLISHED' && !c.publishedAt ? { publishedAt: new Date() } : {}),
      },
      include: fullInclude,
    });
    await this.scoring.invalidate();
    if (c.authorId && c.authorId !== admin.id) {
      await this.notifications.notify(c.authorId, 'CHALLENGE_REVIEW', {
        challengeId: id,
        title: c.title,
        state: to,
      });
    }
    await this.audit.log({
      actorId: admin.id,
      action: 'CHALLENGE_STATE',
      targetType: 'Challenge',
      targetId: id,
      meta: { from: c.state, to },
    });
    return toAuthorView(updated);
  }

  // ---- Hints ----------------------------------------------------------------------------------

  async addHint(challengeId: string, dto: HintUpsertDto, user: AuthUser) {
    const c = await this.manageable(challengeId, user, true);
    const h = await this.prisma.hint.create({ data: { ...dto, challengeId } });
    if (SCORED.includes(c.state)) await this.scoring.invalidate();
    return { id: h.id, content: h.content, cost: h.cost, order: h.order };
  }

  private async manageableHint(hintId: string, user: AuthUser) {
    const h = await this.prisma.hint.findUnique({ where: { id: hintId } });
    if (!h) throw AppException.notFound('Hint not found');
    const c = await this.manageable(h.challengeId, user, true);
    return { hint: h, challenge: c };
  }

  async updateHint(hintId: string, dto: Partial<HintUpsertDto>, user: AuthUser) {
    const { challenge } = await this.manageableHint(hintId, user);
    const h = await this.prisma.hint.update({ where: { id: hintId }, data: dto });
    if (SCORED.includes(challenge.state)) await this.scoring.invalidate();
    return { id: h.id, content: h.content, cost: h.cost, order: h.order };
  }

  async removeHint(hintId: string, user: AuthUser): Promise<void> {
    const { challenge } = await this.manageableHint(hintId, user);
    await this.prisma.hint.delete({ where: { id: hintId } });
    if (SCORED.includes(challenge.state)) await this.scoring.invalidate();
  }
}
