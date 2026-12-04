import { Module } from '@nestjs/common';
import { InvitesService } from './invites.service';
import { TeamMembershipService } from './team-membership.service';
import { InvitesController, TeamsController } from './teams.controller';
import { TeamsService } from './teams.service';

@Module({
  controllers: [TeamsController, InvitesController],
  providers: [TeamsService, InvitesService, TeamMembershipService],
  exports: [TeamsService, InvitesService, TeamMembershipService],
})
export class TeamsModule {}
