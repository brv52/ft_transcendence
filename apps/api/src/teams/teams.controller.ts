import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import {
  JoinTeamDto as JoinTeamSchema,
  TeamCreateDto as TeamCreateSchema,
  TeamInviteCreateDto as TeamInviteCreateSchema,
  TeamListQuery as TeamListQuerySchema,
  TeamMemberUpdateDto as TeamMemberUpdateSchema,
  TeamUpdateDto as TeamUpdateSchema,
} from '@flaghub/shared';
import { createZodDto } from 'nestjs-zod';
import type { AuthUser } from '../auth/auth.types';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { Public } from '../auth/decorators/public.decorator';
import { InvitesService } from './invites.service';
import { AllowAdmin, TeamCaptainGuard, TeamMemberGuard } from './team.guards';
import { TeamsService } from './teams.service';

class TeamCreateDto extends createZodDto(TeamCreateSchema) {}
class TeamUpdateDto extends createZodDto(TeamUpdateSchema) {}
class TeamListQuery extends createZodDto(TeamListQuerySchema) {}
class JoinTeamDto extends createZodDto(JoinTeamSchema) {}
class TeamInviteCreateDto extends createZodDto(TeamInviteCreateSchema) {}
class TeamMemberUpdateDto extends createZodDto(TeamMemberUpdateSchema) {}

const uuid = new ParseUUIDPipe();

@ApiTags('teams')
@Controller('teams')
export class TeamsController {
  constructor(
    private readonly teams: TeamsService,
    private readonly invites: InvitesService,
  ) {}

  @Public()
  @Get()
  list(@Query() q: TeamListQuery) {
    return this.teams.list(q);
  }

  @ApiBearerAuth()
  @Post('join')
  @HttpCode(HttpStatus.OK)
  join(@CurrentUser() user: AuthUser, @Body() dto: JoinTeamDto) {
    return this.teams.join(user, dto.inviteCode);
  }

  @Public()
  @Get(':slug')
  get(@Param('slug') slug: string) {
    return this.teams.getBySlug(slug);
  }

  @ApiBearerAuth()
  @Post()
  create(@CurrentUser() user: AuthUser, @Body() dto: TeamCreateDto) {
    return this.teams.create(user, dto);
  }

  @ApiBearerAuth()
  @UseGuards(TeamCaptainGuard)
  @AllowAdmin()
  @Patch(':id')
  update(@Param('id', uuid) id: string, @Body() dto: TeamUpdateDto, @CurrentUser() user: AuthUser) {
    return this.teams.update(id, dto, user);
  }

  @ApiBearerAuth()
  @UseGuards(TeamCaptainGuard)
  @AllowAdmin()
  @Delete(':id')
  @HttpCode(HttpStatus.NO_CONTENT)
  remove(@Param('id', uuid) id: string, @CurrentUser() user: AuthUser) {
    return this.teams.remove(id, user);
  }

  @ApiBearerAuth()
  @UseGuards(TeamMemberGuard)
  @Get(':id/invite-code')
  inviteCode(@Param('id', uuid) id: string) {
    return this.teams.getInviteCode(id);
  }

  @ApiBearerAuth()
  @UseGuards(TeamCaptainGuard)
  @Post(':id/invite-code/rotate')
  @HttpCode(HttpStatus.OK)
  rotate(@Param('id', uuid) id: string, @CurrentUser() user: AuthUser) {
    return this.teams.rotateInviteCode(id, user);
  }

  @ApiBearerAuth()
  @UseGuards(TeamCaptainGuard)
  @Post(':id/invites')
  invite(
    @Param('id', uuid) id: string,
    @Body() dto: TeamInviteCreateDto,
    @CurrentUser() user: AuthUser,
  ) {
    return this.invites.create(id, dto.username, user);
  }

  @ApiBearerAuth()
  @UseGuards(TeamCaptainGuard)
  @Get(':id/invites')
  listInvites(@Param('id', uuid) id: string) {
    return this.invites.listForTeam(id);
  }

  @ApiBearerAuth()
  @UseGuards(TeamCaptainGuard)
  @Delete(':id/invites/:inviteId')
  @HttpCode(HttpStatus.NO_CONTENT)
  revokeInvite(
    @Param('id', uuid) id: string,
    @Param('inviteId', uuid) inviteId: string,
    @CurrentUser() user: AuthUser,
  ) {
    return this.invites.revoke(id, inviteId, user);
  }

  /** Leave (self), kick (captain) or remove (admin); authorization is checked in the service. */
  @ApiBearerAuth()
  @Delete(':id/members/:userId')
  @HttpCode(HttpStatus.NO_CONTENT)
  removeMember(
    @Param('id', uuid) id: string,
    @Param('userId', uuid) userId: string,
    @CurrentUser() user: AuthUser,
  ) {
    return this.teams.removeMember(id, userId, user);
  }

  @ApiBearerAuth()
  @UseGuards(TeamCaptainGuard)
  @AllowAdmin()
  @Patch(':id/members/:userId')
  @HttpCode(HttpStatus.NO_CONTENT)
  updateMember(
    @Param('id', uuid) id: string,
    @Param('userId', uuid) userId: string,
    @Body() _dto: TeamMemberUpdateDto,
    @CurrentUser() user: AuthUser,
  ) {
    return this.teams.transferCaptaincy(id, userId, user);
  }
}

@ApiTags('teams')
@ApiBearerAuth()
@Controller('invites')
export class InvitesController {
  constructor(private readonly invites: InvitesService) {}

  @Post(':id/accept')
  @HttpCode(HttpStatus.OK)
  accept(@Param('id', uuid) id: string, @CurrentUser() user: AuthUser) {
    return this.invites.accept(user, id);
  }

  @Post(':id/decline')
  @HttpCode(HttpStatus.NO_CONTENT)
  decline(@Param('id', uuid) id: string, @CurrentUser() user: AuthUser) {
    return this.invites.decline(user, id);
  }
}
