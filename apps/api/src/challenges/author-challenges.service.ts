import { stat } from 'node:fs/promises';
import { join } from 'node:path';
import { Inject, Injectable } from '@nestjs/common';
import {
  canTransition,
  type AuthorChallengeView,
  type AuthorFlagView,
  type ChallengeFlagCreateDto,
  type ChallengeFlagPatchDto,
  type ChallengePatchDto,
  type ChallengeUpsertDto,
  defaultEnvVar,
  deployFromLegacy,
  deployImages,
  type DeploySpec,
  flagSetIssues,
  type HintUpsertDto,
  legacyInstanceConfig,
  NO_DEPLOY,
  normalizeDeploy,
  type NormalizedDeploy,
  type PublishWarning,
  toFlagSpec,
} from '@flaghub/shared';
import type { Challenge, ChallengeFlag, ChallengeState, Prisma } from '@prisma/client';
import { AuditService } from '../audit/audit.service';
import type { AuthUser } from '../auth/auth.types';
import { fileUrl } from '../auth/user.mapper';
import { AppException } from '../common/errors/app.exception';
import { APP_CONFIG } from '../config/config.module';
import type { AppConfig } from '../config/config.schema';
import { NotificationsService } from '../notifications/notifications.service';
import { OrchestratorRpcService } from '../orchestrator/orchestrator-rpc.service';
import { PrismaService } from '../prisma/prisma.service';
import { isUniqueViolation } from '../prisma/transactions';
import { ScoringService } from '../scoring/scoring.service';
import {
  deployColumns,
  FLAG_ORDER,
  flagRowData,
  isLegacyDeploy,
  storedFlagIssues,
} from './challenge-flags';
import { deployOf, hasDeployment } from './deployment';
import { FlagService, isValidFlagRegex } from './flag.service';

const SCORED: ChallengeState[] = ['PUBLISHED', 'ARCHIVED'];
const AUTHOR_EDITABLE: ChallengeState[] = ['DRAFT', 'REVIEW'];
const LEGACY_FLAG_KEYS = [
  'scoringType',
  'initialValue',
  'minimumValue',
  'decay',
  'flagType',
  'flag',
  'flagRegex',
] as const;
const LEGACY_DEPLOY_KEYS = ['instanceType', 'imageName', 'internalPort', 'instanceTtlSec'] as const;

type FlagWithCount = ChallengeFlag & { _count: { solves: number } };

type FullChallenge = Challenge & {
  category: { id: string; slug: string; name: string };
  author: { id: string; username: string } | null;
  hints: { id: string; content: string; cost: number; order: number }[];
  files: {
    file: { id: string; originalName: string; size: number; mime: string; sha256: string };
  }[];
  flags: FlagWithCount[];
};

const fullInclude = {
  category: { select: { id: true, slug: true, name: true } },
  author: { select: { id: true, username: true } },
  hints: { orderBy: [{ order: 'asc' }, { id: 'asc' }] },
  files: { include: { file: true } },
  flags: { orderBy: FLAG_ORDER, include: { _count: { select: { solves: true } } } },
} satisfies Prisma.ChallengeInclude;

/** The flag the v1 single-flag fields describe. */
const primaryFlag = <T extends { name: string }>(flags: readonly T[]): T | undefined =>
  flags.find((f) => f.name === 'flag') ?? flags[0];

export function toAuthorFlagView(f: FlagWithCount): AuthorFlagView {
  return {
    id: f.id,
    name: f.name,
    label: f.label,
    order: f.order,
    type: f.type,
    valueSet: f.type === 'STATIC' ? !!f.hash : true,
    regex: f.regex,
    envVar: f.envVar,
    scoringType: f.scoringType,
    initialValue: f.initialValue,
    minimumValue: f.minimumValue,
    decay: f.decay,
    solves: f._count.solves,
  };
}

/** Author/admin view: full configuration, static flags only as "set". */
export function toAuthorView(c: FullChallenge, hasChecker = false): AuthorChallengeView {
  const deploy = deployOf(c);
  const legacy = legacyInstanceConfig(deploy);
  const p = primaryFlag(c.flags);
  return {
    id: c.id,
    slug: c.slug,
    title: c.title,
    description: c.description,
    category: c.category,
    difficulty: c.difficulty,
    state: c.state,
    author: c.author,
    // v1 fields: the primary flag and the single host (compatibility layer).
    scoringType: p?.scoringType ?? 'DYNAMIC',
    initialValue: p?.initialValue ?? 0,
    minimumValue: p?.minimumValue ?? 0,
    decay: p?.decay ?? 1,
    flagType: p?.type ?? 'STATIC',
    flagSet: p ? (p.type === 'STATIC' ? !!p.hash : true) : false,
    flagRegex: p?.regex ?? null,
    flagPrefix: c.flagPrefix,
    instanceType: legacy.instanceType,
    imageName: legacy.imageName,
    internalPort: legacy.internalPort,
    instanceTtlSec: legacy.instanceTtlSec ?? c.ttlSec,
    readonlyRootfs: legacy.readonlyRootfs || c.readonlyRootfs,
    flags: c.flags.map(toAuthorFlagView),
    deployKind: c.deployKind,
    security: c.security,
    attackboxEnabled: c.attackboxEnabled,
    ttlSec: c.ttlSec,
    deploy,
    hasChecker,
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

interface LegacyMerged {
  flagType: ChallengeFlag['type'];
  flagHash: string | null;
  flagRegex: string | null;
  instanceType: 'NONE' | 'HTTP' | 'TCP';
  imageName: string | null;
  internalPort: number | null;
  initialValue: number;
  minimumValue: number;
  scoringType: string;
}

/**
 * Challenge authoring (§10.3): authors own DRAFT/REVIEW challenges; admins manage every state.
 * Non-owners get 404 so challenge ids of others cannot be probed. The v1 single-flag/single-host
 * fields remain as a compatibility layer over ChallengeFlag and deploySpec; multi-flag challenges
 * and labs are edited through /flags and /deploy.
 */
@Injectable()
export class AuthorChallengesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly flags: FlagService,
    private readonly scoring: ScoringService,
    private readonly audit: AuditService,
    private readonly notifications: NotificationsService,
    private readonly orchestrator: OrchestratorRpcService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  private async load(id: string): Promise<FullChallenge> {
    const c = await this.prisma.challenge.findUnique({ where: { id }, include: fullInclude });
    if (!c) throw AppException.notFound('Challenge not found');
    return c;
  }

  /** challenges/<slug>/solve.py exists (the solvability checker can run). */
  async hasChecker(slug: string): Promise<boolean> {
    const s = await stat(join(this.config.CHALLENGES_DIR, slug, 'solve.py')).catch(() => null);
    return !!s?.isFile();
  }

  private async view(c: FullChallenge): Promise<AuthorChallengeView> {
    return toAuthorView(c, await this.hasChecker(c.slug));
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

  /** Validates the merged v1 state (a PATCH may change one field that breaks another). */
  private validateLegacy(m: LegacyMerged): void {
    const issues: { path: string[]; message: string }[] = [];
    if (m.scoringType !== 'STATIC' && m.minimumValue > m.initialValue)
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

  private assertFlagSet(
    flags: readonly { name: string; type: ChallengeFlag['type']; envVar?: string | null }[],
    deploy: NormalizedDeploy,
  ): void {
    const issues = flagSetIssues(
      flags.map((f) => ({ name: f.name, type: f.type, envVar: f.envVar ?? undefined })),
      hasDeployment(deploy),
    );
    if (issues.length)
      throw AppException.badRequest(
        'Invalid flags',
        issues.map((i) => ({ path: ['flags', ...i.path.map(String)], message: i.message })),
      );
  }

  async listMine(user: AuthUser): Promise<AuthorChallengeView[]> {
    const rows = await this.prisma.challenge.findMany({
      where: user.role === 'ADMIN' ? {} : { authorId: user.id },
      include: fullInclude,
      orderBy: { updatedAt: 'desc' },
    });
    return Promise.all(rows.map((r) => this.view(r)));
  }

  async get(id: string, user: AuthUser): Promise<AuthorChallengeView> {
    return this.view(await this.manageable(id, user));
  }

  /** v1 create: one flag named `flag` and an optional single-host deployment. */
  async create(dto: ChallengeUpsertDto, user: AuthUser) {
    await this.assertCategory(dto.categoryId);
    const deploy =
      dto.instanceType === 'NONE'
        ? NO_DEPLOY
        : deployFromLegacy({
            instanceType: dto.instanceType,
            imageName: dto.imageName ?? null,
            internalPort: dto.internalPort ?? null,
            instanceTtlSec: dto.instanceTtlSec ?? null,
          });
    this.validateLegacy({
      flagType: dto.flagType,
      flagHash: dto.flagType === 'STATIC' && dto.flag ? 'set' : null,
      flagRegex: dto.flagType === 'REGEX' ? (dto.flagRegex ?? null) : null,
      instanceType: dto.instanceType,
      imageName: dto.imageName ?? null,
      internalPort: dto.internalPort ?? null,
      initialValue: dto.initialValue,
      minimumValue: dto.minimumValue,
      scoringType: dto.scoringType,
    });
    const spec = toFlagSpec(
      {
        name: 'flag',
        type: dto.flagType,
        ...(dto.flagType === 'STATIC' && dto.flag ? { value: dto.flag } : {}),
        ...(dto.flagType === 'REGEX' && dto.flagRegex ? { regex: dto.flagRegex } : {}),
        ...(dto.flagType === 'DYNAMIC' ? { envVar: 'FLAG' } : {}),
        scoringType: dto.scoringType,
        initialValue: dto.initialValue,
        minimumValue: Math.min(dto.minimumValue, dto.initialValue),
        decay: dto.decay,
      },
      0,
    );
    try {
      const c = await this.prisma.challenge.create({
        data: {
          title: dto.title,
          slug: dto.slug,
          description: dto.description,
          categoryId: dto.categoryId,
          difficulty: dto.difficulty,
          ...(dto.flagPrefix ? { flagPrefix: dto.flagPrefix } : {}),
          ...deployColumns(deploy),
          state: 'DRAFT',
          authorId: user.id,
          flags: { create: [flagRowData(spec, this.flags)] },
        },
        include: fullInclude,
      });
      await this.audit.log({
        actorId: user.id,
        action: 'CHALLENGE_CREATE',
        targetType: 'Challenge',
        targetId: c.id,
      });
      return this.view(c);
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
    const touchesFlag = LEGACY_FLAG_KEYS.some((k) => dto[k] !== undefined);
    const touchesDeploy = LEGACY_DEPLOY_KEYS.some((k) => dto[k] !== undefined);
    const beforeDeploy = deployOf(before);
    if (touchesFlag && before.flags.length !== 1) {
      throw AppException.badRequest(
        'This challenge has several flags: edit them with /author/challenges/:id/flags',
      );
    }
    if (touchesDeploy && !isLegacyDeploy(beforeDeploy)) {
      throw AppException.badRequest(
        'This challenge has a v2 deployment: edit it with PUT /author/challenges/:id/deploy',
      );
    }

    const p = primaryFlag(before.flags)!;
    const flagType = dto.flagType ?? p.type;
    if (dto.flag !== undefined && flagType !== 'STATIC') {
      throw AppException.badRequest('`flag` is only used with STATIC flags', [
        { path: ['flag'], message: 'Only for STATIC flags' },
      ]);
    }
    const hash =
      flagType === 'STATIC'
        ? dto.flag
          ? this.flags.hashStatic(dto.flag)
          : p.type === 'STATIC'
            ? p.hash
            : null
        : null;
    const regex = flagType === 'REGEX' ? (dto.flagRegex ?? p.regex) : null;
    const scoringType = dto.scoringType ?? p.scoringType;
    const initialValue = dto.initialValue ?? p.initialValue;
    const minimumValue = dto.minimumValue ?? p.minimumValue;

    const legacy = legacyInstanceConfig(beforeDeploy);
    const instanceType = dto.instanceType ?? legacy.instanceType;
    const imageName = instanceType === 'NONE' ? null : (dto.imageName ?? legacy.imageName);
    const internalPort = instanceType === 'NONE' ? null : (dto.internalPort ?? legacy.internalPort);
    this.validateLegacy({
      flagType,
      flagHash: hash,
      flagRegex: regex,
      instanceType,
      imageName,
      internalPort,
      initialValue,
      minimumValue,
      scoringType,
    });
    const deploy = touchesDeploy
      ? deployFromLegacy({
          instanceType,
          imageName,
          internalPort,
          instanceTtlSec: dto.instanceTtlSec ?? legacy.instanceTtlSec,
          readonlyRootfs: legacy.readonlyRootfs,
        })
      : beforeDeploy;
    const mergedFlags = before.flags.map((f) =>
      f.id === p.id
        ? {
            ...f,
            type: flagType,
            envVar: flagType === 'DYNAMIC' ? (f.envVar ?? defaultEnvVar(f.name)) : null,
          }
        : f,
    );
    this.assertFlagSet(mergedFlags, deploy);

    const data: Prisma.ChallengeUpdateInput = {
      ...(dto.title !== undefined ? { title: dto.title } : {}),
      ...(dto.slug !== undefined ? { slug: dto.slug } : {}),
      ...(dto.description !== undefined ? { description: dto.description } : {}),
      ...(dto.categoryId !== undefined ? { category: { connect: { id: dto.categoryId } } } : {}),
      ...(dto.difficulty !== undefined ? { difficulty: dto.difficulty } : {}),
      ...(dto.flagPrefix !== undefined ? { flagPrefix: dto.flagPrefix } : {}),
      ...(touchesDeploy ? deployColumns(deploy) : {}),
      ...(touchesFlag
        ? {
            flags: {
              update: {
                where: { id: p.id },
                data: {
                  type: flagType,
                  hash,
                  regex,
                  envVar: flagType === 'DYNAMIC' ? (p.envVar ?? defaultEnvVar(p.name)) : null,
                  scoringType,
                  initialValue,
                  minimumValue: scoringType === 'STATIC' ? initialValue : minimumValue,
                  decay: dto.decay ?? p.decay,
                },
              },
            },
          }
        : {}),
    };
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
      return this.view(c);
    } catch (err) {
      this.slugConflict(err);
    }
  }

  // ---- Flags (v2) -----------------------------------------------------------------------------

  private flagConflict(err: unknown): never {
    if (isUniqueViolation(err) || (err as { duplicate?: boolean }).duplicate) {
      throw AppException.conflict('A flag with this name already exists', [
        { path: ['name'], message: 'Already used' },
      ]);
    }
    throw err;
  }

  async addFlag(challengeId: string, dto: ChallengeFlagCreateDto, user: AuthUser) {
    const c = await this.manageable(challengeId, user, true);
    const spec = toFlagSpec(dto, c.flags.length);
    if (c.flags.some((f) => f.name === spec.name)) this.flagConflict({ duplicate: true });
    const row = flagRowData(spec, this.flags);
    const issues = storedFlagIssues(row);
    if (issues.length) throw AppException.badRequest('Invalid flag', issues);
    this.assertFlagSet([...c.flags, row], deployOf(c));
    try {
      const f = await this.prisma.challengeFlag.create({
        data: { ...row, challengeId },
        include: { _count: { select: { solves: true } } },
      });
      if (SCORED.includes(c.state)) await this.scoring.invalidate();
      await this.audit.log({
        actorId: user.id,
        action: 'CHALLENGE_FLAG_ADD',
        targetType: 'Challenge',
        targetId: challengeId,
        meta: { flag: f.name, type: f.type },
      });
      return toAuthorFlagView(f);
    } catch (err) {
      this.flagConflict(err);
    }
  }

  private async manageableFlag(challengeId: string, flagId: string, user: AuthUser) {
    const c = await this.manageable(challengeId, user, true);
    const flag = c.flags.find((f) => f.id === flagId);
    if (!flag) throw AppException.notFound('Flag not found');
    return { c, flag };
  }

  async updateFlag(
    challengeId: string,
    flagId: string,
    dto: ChallengeFlagPatchDto,
    user: AuthUser,
  ) {
    const { c, flag } = await this.manageableFlag(challengeId, flagId, user);
    if (dto.name !== undefined && dto.name !== flag.name && SCORED.includes(c.state)) {
      throw AppException.badRequest(
        'The name of a flag of a published challenge cannot change (dynamic flags derive from it)',
      );
    }
    const type = dto.type ?? flag.type;
    if (dto.value !== undefined && type !== 'STATIC')
      throw AppException.badRequest('Invalid flag', [
        { path: ['value'], message: 'Only for STATIC flags' },
      ]);
    const name = dto.name ?? flag.name;
    if (name !== flag.name && c.flags.some((f) => f.name === name))
      this.flagConflict({ duplicate: true });
    const scoringType = dto.scoringType ?? flag.scoringType;
    const initialValue = dto.initialValue ?? flag.initialValue;
    const merged = {
      name,
      label: dto.label ?? flag.label,
      order: dto.order ?? flag.order,
      type,
      hash:
        type === 'STATIC'
          ? dto.value
            ? this.flags.hashStatic(dto.value)
            : flag.type === 'STATIC'
              ? flag.hash
              : null
          : null,
      regex: type === 'REGEX' ? (dto.regex ?? flag.regex) : null,
      envVar:
        type === 'DYNAMIC'
          ? (dto.envVar ?? (flag.type === 'DYNAMIC' ? flag.envVar : null) ?? defaultEnvVar(name))
          : null,
      scoringType,
      initialValue,
      minimumValue:
        scoringType === 'STATIC' ? initialValue : (dto.minimumValue ?? flag.minimumValue),
      decay: dto.decay ?? flag.decay,
    };
    const issues = storedFlagIssues(merged);
    if (issues.length) throw AppException.badRequest('Invalid flag', issues);
    this.assertFlagSet(
      c.flags.map((f) => (f.id === flagId ? merged : f)),
      deployOf(c),
    );
    try {
      const f = await this.prisma.challengeFlag.update({
        where: { id: flagId },
        data: merged,
        include: { _count: { select: { solves: true } } },
      });
      if (SCORED.includes(c.state)) await this.scoring.invalidate();
      await this.audit.log({
        actorId: user.id,
        action: 'CHALLENGE_FLAG_UPDATE',
        targetType: 'Challenge',
        targetId: challengeId,
        meta: {
          flag: f.name,
          fields: Object.keys(dto).map((k) => (k === 'value' ? 'value(set)' : k)),
        },
      });
      return toAuthorFlagView(f);
    } catch (err) {
      this.flagConflict(err);
    }
  }

  async removeFlag(challengeId: string, flagId: string, user: AuthUser): Promise<void> {
    const { c, flag } = await this.manageableFlag(challengeId, flagId, user);
    if (c.flags.length <= 1) throw AppException.conflict('A challenge keeps at least one flag');
    if (flag._count.solves > 0)
      throw AppException.conflict('This flag has solves and cannot be deleted');
    await this.prisma.challengeFlag.delete({ where: { id: flagId } });
    if (SCORED.includes(c.state)) await this.scoring.invalidate();
    await this.audit.log({
      actorId: user.id,
      action: 'CHALLENGE_FLAG_DELETE',
      targetType: 'Challenge',
      targetId: challengeId,
      meta: { flag: flag.name },
    });
  }

  // ---- Deployment (v2) ------------------------------------------------------------------------

  /** PUT /author/challenges/:id/deploy — every image must exist on the Docker host. */
  async setDeploy(challengeId: string, dto: DeploySpec, user: AuthUser) {
    const c = await this.manageable(challengeId, user, true);
    const deploy = normalizeDeploy(dto);
    this.assertFlagSet(c.flags, deploy);
    const images = deployImages(deploy);
    if (images.length) {
      const found = await this.orchestrator.inspect(images);
      const issues = deploy.hosts
        .map((h, i) => ({ h, i }))
        .filter(({ h }) => !found[h.image])
        .map(({ h, i }) => ({
          path: ['hosts', String(i), 'image'],
          message: `Image ${h.image} is not built on the host`,
        }));
      if (issues.length) throw AppException.badRequest('Unknown image', issues);
    }
    const updated = await this.prisma.challenge.update({
      where: { id: challengeId },
      data: deployColumns(deploy),
      include: fullInclude,
    });
    await this.audit.log({
      actorId: user.id,
      action: 'CHALLENGE_DEPLOY',
      targetType: 'Challenge',
      targetId: challengeId,
      meta: { kind: deploy.kind, hosts: deploy.hosts.map((h) => h.name) },
    });
    return this.view(updated);
  }

  /** GET /author/images */
  async images(): Promise<string[]> {
    return (await this.orchestrator.images()).sort();
  }

  // ---- Review & state -------------------------------------------------------------------------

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

  /** Publishing a deployed challenge without a passing check warns (never blocks). */
  private async publishWarnings(c: FullChallenge): Promise<PublishWarning[]> {
    if (!hasDeployment(deployOf(c))) return [];
    const last = await this.prisma.challengeCheck.findFirst({
      where: { challengeId: c.id, status: { not: 'RUNNING' } },
      orderBy: { createdAt: 'desc' },
      select: { status: true },
    });
    if (!last) return c.deployKind === 'LAB' || c.security === 'MACHINE' ? ['NO_CHECK'] : [];
    return last.status === 'PASSED' ? [] : ['LAST_CHECK_FAILED'];
  }

  /** POST /admin/challenges/:id/state (only admins publish, so `machine` always gets reviewed) */
  async setState(id: string, to: ChallengeState, admin: AuthUser) {
    const c = await this.load(id);
    if (c.state === to) return this.view(c);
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
    const warnings = to === 'PUBLISHED' ? await this.publishWarnings(updated) : [];
    await this.audit.log({
      actorId: admin.id,
      action: 'CHALLENGE_STATE',
      targetType: 'Challenge',
      targetId: id,
      meta: { from: c.state, to, ...(warnings.length ? { warnings } : {}) },
    });
    const view = await this.view(updated);
    return warnings.length ? { ...view, warnings } : view;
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
