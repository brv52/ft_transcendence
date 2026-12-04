import { Injectable } from '@nestjs/common';
import type { TeamRole } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';

export interface Membership {
  teamId: string;
  role: TeamRole;
}

/** Authoritative membership lookup (access tokens' `tid` may be up to 15 minutes stale). */
@Injectable()
export class TeamMembershipService {
  constructor(private readonly prisma: PrismaService) {}

  find(userId: string): Promise<Membership | null> {
    return this.prisma.teamMember.findUnique({
      where: { userId },
      select: { teamId: true, role: true },
    });
  }
}
