import { Injectable } from '@nestjs/common';
import { TEAM, type InviteStatus, type MyInviteView, type TeamInviteView } from '@flaghub/shared';
import { AuditService } from '../audit/audit.service';
import type { AuthUser } from '../auth/auth.types';
import { fileUrl } from '../auth/user.mapper';
import { AppException } from '../common/errors/app.exception';
import { NotificationsService } from '../notifications/notifications.service';
import { PrismaService } from '../prisma/prisma.service';
import { serializable } from '../prisma/transactions';
import { teamSummary, TeamsService } from './teams.service';

type InviteRow = {
  id: string;
  status: InviteStatus;
  expiresAt: Date;
  createdAt: Date;
};

const inviteView = (i: InviteRow) => ({
  id: i.id,
  status: i.status,
  expiresAt: i.expiresAt.toISOString(),
  createdAt: i.createdAt.toISOString(),
});

/** Direct team invites (§10.3): captain → user, accepted/declined by the user, 7-day expiry. */
@Injectable()
export class InvitesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly teams: TeamsService,
    private readonly audit: AuditService,
    private readonly notifications: NotificationsService,
  ) {}

  async create(teamId: string, username: string, actor: AuthUser) {
    const team = await this.prisma.team.findUnique({
      where: { id: teamId },
      include: { _count: { select: { members: true } } },
    });
    if (!team) throw AppException.notFound('Team not found');
    const target = await this.prisma.user.findUnique({
      where: { username },
      include: { membership: true },
    });
    if (!target || target.bannedAt) throw AppException.notFound('User not found');
    if (target.id === actor.id) throw AppException.badRequest('You cannot invite yourself');
    if (target.membership) throw AppException.conflict('This user is already in a team');
    const cfg = await this.prisma.ctfConfig.findUnique({ where: { id: 1 } });
    const max = cfg?.maxTeamSize ?? TEAM.defaultMaxSize;
    if (team._count.members >= max)
      throw AppException.conflict(`Team is full (max ${max} members)`);
    const pending = await this.prisma.teamInvite.findFirst({
      where: { teamId, invitedUserId: target.id, status: 'PENDING', expiresAt: { gt: new Date() } },
    });
    if (pending) throw AppException.conflict('This user already has a pending invite');

    const invite = await this.prisma.teamInvite.create({
      data: {
        teamId,
        invitedUserId: target.id,
        invitedById: actor.id,
        expiresAt: new Date(Date.now() + TEAM.inviteTtlSec * 1000),
      },
    });
    await this.notifications.notify(target.id, 'TEAM_INVITE', {
      inviteId: invite.id,
      teamId,
      teamName: team.name,
    });
    await this.audit.log({
      actorId: actor.id,
      action: 'TEAM_INVITE_CREATE',
      targetType: 'TeamInvite',
      targetId: invite.id,
      meta: { teamId, userId: target.id },
    });
    return { ...inviteView(invite), user: { id: target.id, username: target.username } };
  }

  async listForTeam(teamId: string): Promise<TeamInviteView[]> {
    const rows = await this.prisma.teamInvite.findMany({
      where: { teamId, status: 'PENDING', expiresAt: { gt: new Date() } },
      include: { invitedUser: true },
      orderBy: { createdAt: 'desc' },
    });
    return rows.map((i) => ({
      ...inviteView(i),
      user: {
        id: i.invitedUser.id,
        username: i.invitedUser.username,
        avatarUrl: fileUrl(i.invitedUser.avatarFileId),
      },
    }));
  }

  async revoke(teamId: string, inviteId: string, actor: AuthUser): Promise<void> {
    const { count } = await this.prisma.teamInvite.updateMany({
      where: { id: inviteId, teamId, status: 'PENDING' },
      data: { status: 'REVOKED' },
    });
    if (count === 0) throw AppException.notFound('Invite not found');
    await this.audit.log({
      actorId: actor.id,
      action: 'TEAM_INVITE_REVOKE',
      targetType: 'TeamInvite',
      targetId: inviteId,
    });
  }

  async listMine(userId: string): Promise<MyInviteView[]> {
    const rows = await this.prisma.teamInvite.findMany({
      where: { invitedUserId: userId, status: 'PENDING', expiresAt: { gt: new Date() } },
      include: { team: true, invitedBy: true },
      orderBy: { createdAt: 'desc' },
    });
    return rows.map((i) => ({
      ...inviteView(i),
      team: teamSummary(i.team),
      invitedBy: { id: i.invitedBy.id, username: i.invitedBy.username },
    }));
  }

  /** Loads my invite and enforces it is still actionable (expiring it lazily). */
  private async actionable(userId: string, inviteId: string) {
    const invite = await this.prisma.teamInvite.findFirst({
      where: { id: inviteId, invitedUserId: userId },
      include: { team: true },
    });
    if (!invite) throw AppException.notFound('Invite not found');
    if (invite.status !== 'PENDING')
      throw AppException.conflict('This invite is no longer pending');
    if (invite.expiresAt <= new Date()) {
      await this.prisma.teamInvite.update({
        where: { id: invite.id },
        data: { status: 'EXPIRED' },
      });
      throw AppException.conflict('This invite has expired');
    }
    return invite;
  }

  async accept(user: AuthUser, inviteId: string) {
    const invite = await this.actionable(user.id, inviteId);
    await serializable(this.prisma, async (tx) => {
      // Re-check status inside the transaction so a concurrent revoke wins cleanly.
      const { count } = await tx.teamInvite.updateMany({
        where: { id: invite.id, status: 'PENDING' },
        data: { status: 'ACCEPTED' },
      });
      if (count === 0) throw AppException.conflict('This invite is no longer pending');
      await this.teams.addMemberTx(tx, invite.teamId, user.id);
    });
    const me = await this.prisma.user.findUniqueOrThrow({ where: { id: user.id } });
    await this.teams.notifyJoined(invite.teamId, me);
    await this.audit.log({
      actorId: user.id,
      action: 'TEAM_JOIN',
      targetType: 'Team',
      targetId: invite.teamId,
      meta: { inviteId },
    });
    return teamSummary(invite.team);
  }

  async decline(user: AuthUser, inviteId: string): Promise<void> {
    const invite = await this.actionable(user.id, inviteId);
    await this.prisma.teamInvite.update({ where: { id: invite.id }, data: { status: 'DECLINED' } });
  }
}
