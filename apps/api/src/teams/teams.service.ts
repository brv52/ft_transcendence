import { HttpStatus, Injectable } from '@nestjs/common';
import {
  slugify,
  TEAM,
  type TeamCreateDto,
  type TeamListQuery,
  type TeamUpdateDto,
  type Paginated,
  type TeamDetail,
  type TeamListItem,
} from '@flaghub/shared';
import type { Prisma, Team } from '@prisma/client';
import { randomBytes } from 'node:crypto';
import { AchievementsService } from '../achievements/achievements.service';
import { AuditService } from '../audit/audit.service';
import type { AuthUser } from '../auth/auth.types';
import { fileUrl, wsUser } from '../auth/user.mapper';
import { AppException } from '../common/errors/app.exception';
import { pageArgs, paginated } from '../common/http/pagination';
import { NotificationsService } from '../notifications/notifications.service';
import { PrismaService } from '../prisma/prisma.service';
import { RealtimeService } from '../realtime/realtime.service';
import { ScoringService } from '../scoring/scoring.service';
import { isUniqueViolation, serializable } from '../prisma/transactions';
import { generateInviteCode } from './invite-code';

type Tx = Prisma.TransactionClient;

export const teamSummary = (t: Pick<Team, 'id' | 'name' | 'slug'>) => ({
  id: t.id,
  name: t.name,
  slug: t.slug,
});

const alreadyInTeam = () => AppException.conflict('You are already in a team');
const teamFull = (max: number) =>
  new AppException(HttpStatus.CONFLICT, 'CONFLICT', `Team is full (max ${max} members)`, {
    maxTeamSize: max,
  });

export type WsUserRow = { id: string; username: string; avatarFileId: string | null };
export interface DetachOutcome {
  teamId: string | null;
  teamDeleted: boolean;
  /** Set when the departing captain's role passed to another member. */
  newCaptain: WsUserRow | null;
}

@Injectable()
export class TeamsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly notifications: NotificationsService,
    private readonly scoring: ScoringService,
    private readonly realtime: RealtimeService,
    private readonly achievements: AchievementsService,
  ) {}

  private async maxTeamSize(db: Tx | PrismaService = this.prisma): Promise<number> {
    const cfg = await db.ctfConfig.findUnique({ where: { id: 1 }, select: { maxTeamSize: true } });
    return cfg?.maxTeamSize ?? TEAM.defaultMaxSize;
  }

  private async getTeam(teamId: string, db: Tx | PrismaService = this.prisma): Promise<Team> {
    const team = await db.team.findUnique({ where: { id: teamId } });
    if (!team) throw AppException.notFound('Team not found');
    return team;
  }

  /** Maps unique violations on name/slug to a 409 on the `name` field. */
  private nameConflict(err: unknown): never {
    if (isUniqueViolation(err, 'name') || isUniqueViolation(err, 'slug')) {
      throw AppException.conflict('A team with this (or a very similar) name already exists', [
        { path: ['name'], message: 'Name already taken' },
      ]);
    }
    throw err;
  }

  private slugFor(name: string): string {
    return slugify(name) || `team-${randomBytes(4).toString('hex')}`;
  }

  // ---- Queries --------------------------------------------------------------------------------

  async list(q: TeamListQuery): Promise<Paginated<TeamListItem>> {
    const where: Prisma.TeamWhereInput = q.q
      ? { name: { contains: q.q, mode: 'insensitive' } }
      : {};
    const [rows, total, board] = await Promise.all([
      this.prisma.team.findMany({
        where,
        orderBy: { name: 'asc' },
        ...pageArgs(q),
        include: { _count: { select: { members: true, solves: true } } },
      }),
      this.prisma.team.count({ where }),
      this.scoring.board(),
    ]);
    const ranks = new Map(board.map((r) => [r.team.id, r]));
    return paginated(
      rows.map((t) => ({
        ...teamSummary(t),
        description: t.description,
        avatarUrl: fileUrl(t.avatarFileId),
        memberCount: t._count.members,
        solveCount: t._count.solves,
        score: ranks.get(t.id)?.score ?? 0,
        rank: ranks.get(t.id)?.rank ?? null,
      })),
      total,
      q,
    );
  }

  async getBySlug(slug: string): Promise<TeamDetail> {
    const team = await this.prisma.team.findUnique({
      where: { slug },
      include: {
        members: { include: { user: true }, orderBy: { joinedAt: 'asc' } },
        solves: {
          where: { challenge: { state: { in: ['PUBLISHED', 'ARCHIVED'] } } },
          include: { challenge: { include: { category: true } }, user: true },
          orderBy: { createdAt: 'asc' },
        },
      },
    });
    if (!team) throw AppException.notFound('Team not found');
    return {
      ...teamSummary(team),
      description: team.description,
      avatarUrl: fileUrl(team.avatarFileId),
      createdAt: team.createdAt.toISOString(),
      score: (await this.scoring.teamRow(team.id))?.score ?? 0,
      rank: (await this.scoring.teamRow(team.id))?.rank ?? null,
      members: team.members.map((m) => ({
        id: m.user.id,
        username: m.user.username,
        avatarUrl: fileUrl(m.user.avatarFileId),
        role: m.role,
        joinedAt: m.joinedAt.toISOString(),
      })),
      solves: team.solves.map((s) => ({
        challenge: {
          id: s.challenge.id,
          slug: s.challenge.slug,
          title: s.challenge.title,
          category: s.challenge.category.slug,
        },
        user: { id: s.user.id, username: s.user.username },
        firstBlood: s.firstBlood,
        createdAt: s.createdAt.toISOString(),
      })),
    };
  }

  // ---- Lifecycle ------------------------------------------------------------------------------

  async create(user: AuthUser, dto: TeamCreateDto) {
    try {
      const team = await serializable(this.prisma, async (tx) => {
        if (await tx.teamMember.findUnique({ where: { userId: user.id } })) throw alreadyInTeam();
        const created = await tx.team.create({
          data: {
            name: dto.name,
            slug: this.slugFor(dto.name),
            description: dto.description,
            inviteCode: generateInviteCode(),
          },
        });
        await tx.teamMember.create({
          data: { teamId: created.id, userId: user.id, role: 'CAPTAIN' },
        });
        return created;
      });
      await this.realtime.joinTeam(user.id, team.id);
      await this.achievements.evaluate(user.id, { kind: 'team_join' });
      await this.audit.log({
        actorId: user.id,
        action: 'TEAM_CREATE',
        targetType: 'Team',
        targetId: team.id,
      });
      return { ...teamSummary(team), description: team.description, inviteCode: team.inviteCode };
    } catch (err) {
      this.nameConflict(err);
    }
  }

  async update(teamId: string, dto: TeamUpdateDto, actor: AuthUser) {
    await this.getTeam(teamId);
    try {
      const team = await this.prisma.team.update({
        where: { id: teamId },
        data: {
          ...(dto.name !== undefined ? { name: dto.name, slug: this.slugFor(dto.name) } : {}),
          ...(dto.description !== undefined ? { description: dto.description } : {}),
        },
      });
      await this.audit.log({
        actorId: actor.id,
        action: 'TEAM_UPDATE',
        targetType: 'Team',
        targetId: teamId,
        meta: { fields: Object.keys(dto) },
      });
      return { ...teamSummary(team), description: team.description };
    } catch (err) {
      this.nameConflict(err);
    }
  }

  /** Captains may delete only a team without solves; admins may delete any team. */
  async remove(teamId: string, actor: AuthUser): Promise<void> {
    const team = await this.getTeam(teamId);
    const memberIds = await serializable(this.prisma, async (tx) => {
      const solves = await tx.solve.count({ where: { teamId } });
      if (solves > 0 && actor.role !== 'ADMIN') {
        throw AppException.conflict('A team with solves cannot be deleted');
      }
      const members = await tx.teamMember.findMany({ where: { teamId }, select: { userId: true } });
      await tx.team.delete({ where: { id: teamId } });
      return members.map((m) => m.userId).filter((id) => id !== actor.id);
    });
    await this.realtime.disbandTeam(teamId);
    await this.notifications.notifyMany(memberIds, 'TEAM_KICK', {
      teamId,
      teamName: team.name,
      reason: 'deleted',
    });
    await this.audit.log({
      actorId: actor.id,
      action: 'TEAM_DELETE',
      targetType: 'Team',
      targetId: teamId,
      meta: { name: team.name },
    });
  }

  async getInviteCode(teamId: string) {
    return { inviteCode: (await this.getTeam(teamId)).inviteCode };
  }

  async rotateInviteCode(teamId: string, actor: AuthUser) {
    await this.getTeam(teamId);
    const team = await this.prisma.team.update({
      where: { id: teamId },
      data: { inviteCode: generateInviteCode() },
    });
    await this.audit.log({
      actorId: actor.id,
      action: 'TEAM_INVITE_CODE_ROTATE',
      targetType: 'Team',
      targetId: teamId,
    });
    return { inviteCode: team.inviteCode };
  }

  // ---- Membership -----------------------------------------------------------------------------

  /**
   * Adds a user inside a SERIALIZABLE transaction so two concurrent joins at the size limit
   * cannot both succeed (one is retried and then sees the team full).
   */
  async addMemberTx(tx: Tx, teamId: string, userId: string): Promise<void> {
    if (await tx.teamMember.findUnique({ where: { userId } })) throw alreadyInTeam();
    const [count, max] = await Promise.all([
      tx.teamMember.count({ where: { teamId } }),
      this.maxTeamSize(tx),
    ]);
    if (count >= max) throw teamFull(max);
    await tx.teamMember.create({ data: { teamId, userId, role: 'MEMBER' } });
  }

  /** After a committed join: room membership, `team:member` for teammates, notifications. */
  async notifyJoined(teamId: string, user: WsUserRow): Promise<void> {
    await this.realtime.joinTeam(user.id, teamId);
    this.realtime.toTeam(teamId, 'team:member', { event: 'joined', user: wsUser(user) });
    const others = await this.prisma.teamMember.findMany({
      where: { teamId, userId: { not: user.id } },
      select: { userId: true },
    });
    await this.notifications.notifyMany(
      others.map((m) => m.userId),
      'TEAM_JOIN',
      { teamId, userId: user.id, username: user.username },
    );
    await this.achievements.evaluate(user.id, { kind: 'team_join' });
  }

  async join(user: AuthUser, inviteCode: string) {
    const team = await this.prisma.team.findUnique({ where: { inviteCode } });
    if (!team) throw AppException.notFound('Invalid invite code');
    await serializable(this.prisma, (tx) => this.addMemberTx(tx, team.id, user.id));
    const me = await this.prisma.user.findUniqueOrThrow({ where: { id: user.id } });
    await this.notifyJoined(team.id, me);
    await this.audit.log({
      actorId: user.id,
      action: 'TEAM_JOIN',
      targetType: 'Team',
      targetId: team.id,
    });
    return teamSummary(team);
  }

  /**
   * DELETE /teams/:id/members/:userId — leave (self), kick (captain) or remove (admin).
   * A captain leaving must transfer captaincy first unless they are the last member; the last
   * member leaving deletes the team when it has no solves.
   */
  async removeMember(teamId: string, userId: string, actor: AuthUser): Promise<void> {
    const team = await this.getTeam(teamId);
    const self = actor.id === userId;
    const targetUser = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { id: true, username: true, avatarFileId: true },
    });
    const outcome = await serializable(this.prisma, async (tx) => {
      const [target, actorMembership] = await Promise.all([
        tx.teamMember.findUnique({ where: { userId } }),
        tx.teamMember.findUnique({ where: { userId: actor.id } }),
      ]);
      const isCaptain = actorMembership?.teamId === teamId && actorMembership.role === 'CAPTAIN';
      if (!self && !isCaptain && actor.role !== 'ADMIN')
        throw AppException.forbidden('Captain only');
      if (!target || target.teamId !== teamId)
        throw AppException.notFound('Not a member of this team');

      if (self && target.role === 'CAPTAIN') {
        const others = await tx.teamMember.count({ where: { teamId, userId: { not: userId } } });
        if (others > 0) throw AppException.conflict('Transfer captaincy before leaving the team');
      }
      return this.detachTx(tx, userId);
    });
    if (targetUser) await this.afterDetach(targetUser, outcome, self ? 'left' : 'kicked');
    if (!self) {
      await this.notifications.notify(userId, 'TEAM_KICK', { teamId, teamName: team.name });
    }
    await this.audit.log({
      actorId: actor.id,
      action: self ? 'TEAM_LEAVE' : 'TEAM_KICK',
      targetType: 'Team',
      targetId: teamId,
      meta: { userId, teamDeleted: outcome.teamDeleted },
    });
  }

  /**
   * Removes a user from their team (if any). A departing captain is replaced by the longest-serving
   * member; an emptied team without solves is deleted. Used by leave/kick, account deletion and
   * admin deletion.
   */
  async detachTx(tx: Tx, userId: string): Promise<DetachOutcome> {
    const membership = await tx.teamMember.findUnique({ where: { userId } });
    if (!membership) return { teamId: null, teamDeleted: false, newCaptain: null };
    const { teamId } = membership;
    let newCaptain: WsUserRow | null = null;
    await tx.teamMember.delete({ where: { userId } });
    if (membership.role === 'CAPTAIN') {
      const successor = await tx.teamMember.findFirst({
        where: { teamId },
        orderBy: [{ joinedAt: 'asc' }, { userId: 'asc' }],
        include: { user: { select: { id: true, username: true, avatarFileId: true } } },
      });
      if (successor) {
        await tx.teamMember.update({
          where: { userId: successor.userId },
          data: { role: 'CAPTAIN' },
        });
        newCaptain = successor.user;
      }
    }
    const remaining = await tx.teamMember.count({ where: { teamId } });
    if (remaining === 0 && (await tx.solve.count({ where: { teamId } })) === 0) {
      await tx.team.delete({ where: { id: teamId } });
      return { teamId, teamDeleted: true, newCaptain: null };
    }
    return { teamId, teamDeleted: false, newCaptain };
  }

  /**
   * Live side of a committed detach: the user's sockets leave the team room, teammates get
   * `team:member` (left/kicked, and `captain` when captaincy passed on), a deleted team's room is
   * emptied.
   */
  async afterDetach(
    user: WsUserRow,
    outcome: DetachOutcome,
    event: 'left' | 'kicked',
  ): Promise<void> {
    if (!outcome.teamId) return;
    await this.realtime.leaveTeam(user.id, outcome.teamId);
    if (outcome.teamDeleted) {
      await this.realtime.disbandTeam(outcome.teamId);
      return;
    }
    this.realtime.toTeam(outcome.teamId, 'team:member', { event, user: wsUser(user) });
    if (outcome.newCaptain) {
      this.realtime.toTeam(outcome.teamId, 'team:member', {
        event: 'captain',
        user: wsUser(outcome.newCaptain),
      });
    }
  }

  /** PATCH /teams/:id/members/:userId {role:'CAPTAIN'} — transfers captaincy. */
  async transferCaptaincy(teamId: string, userId: string, actor: AuthUser): Promise<void> {
    await this.getTeam(teamId);
    const captain = await serializable(this.prisma, async (tx) => {
      const target = await tx.teamMember.findUnique({ where: { userId } });
      if (!target || target.teamId !== teamId)
        throw AppException.notFound('Not a member of this team');
      if (target.role === 'CAPTAIN') return null;
      await tx.teamMember.updateMany({
        where: { teamId, role: 'CAPTAIN' },
        data: { role: 'MEMBER' },
      });
      await tx.teamMember.update({ where: { userId }, data: { role: 'CAPTAIN' } });
      return tx.user.findUniqueOrThrow({
        where: { id: userId },
        select: { id: true, username: true, avatarFileId: true },
      });
    });
    if (captain)
      this.realtime.toTeam(teamId, 'team:member', { event: 'captain', user: wsUser(captain) });
    await this.audit.log({
      actorId: actor.id,
      action: 'TEAM_CAPTAIN_TRANSFER',
      targetType: 'Team',
      targetId: teamId,
      meta: { userId },
    });
  }
}
