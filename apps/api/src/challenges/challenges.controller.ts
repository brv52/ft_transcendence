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
  Put,
  Query,
  Req,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import {
  AdminChallengeStateDto as AdminChallengeStateSchema,
  ChallengeListQuery as ChallengeListQuerySchema,
  ChallengePatchDto as ChallengePatchSchema,
  ChallengeUpsertDto as ChallengeUpsertSchema,
  ChallengeFlagCreateDto as ChallengeFlagCreateSchema,
  ChallengeFlagPatchDto as ChallengeFlagPatchSchema,
  DeploySpec as DeploySpecSchema,
  FlagSubmitDto as FlagSubmitSchema,
  HintUpsertDto as HintUpsertSchema,
} from '@flaghub/shared';
import type { Request } from 'express';
import { createZodDto } from 'nestjs-zod';
import type { AuthUser } from '../auth/auth.types';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { OptionalAuth } from '../auth/decorators/public.decorator';
import { Roles } from '../auth/decorators/roles.decorator';
import { LIMITS, RateLimit } from '../rate-limit/rate-limit.decorator';
import { ScoringService } from '../scoring/scoring.service';
import { AuthorChallengesService } from './author-challenges.service';
import { ChallengeImportService } from './challenge-import.service';
import { ChallengesService } from './challenges.service';
import { ChecksService } from './checks.service';

class ChallengeListQuery extends createZodDto(ChallengeListQuerySchema) {}
class ChallengeUpsertDto extends createZodDto(ChallengeUpsertSchema) {}
class ChallengePatchDto extends createZodDto(ChallengePatchSchema) {}
class FlagSubmitDto extends createZodDto(FlagSubmitSchema) {}
class HintUpsertDto extends createZodDto(HintUpsertSchema) {}
class HintPatchDto extends createZodDto(
  HintUpsertSchema.partial().refine((v) => Object.keys(v).length > 0, {
    message: 'Nothing to update',
  }),
) {}
class AdminChallengeStateDto extends createZodDto(AdminChallengeStateSchema) {}
class ChallengeFlagCreateDto extends createZodDto(ChallengeFlagCreateSchema) {}
class ChallengeFlagPatchDto extends createZodDto(
  ChallengeFlagPatchSchema.refine((v) => Object.keys(v).length > 0, {
    message: 'Nothing to update',
  }),
) {}
class DeploySpecDto extends createZodDto(DeploySpecSchema) {}

const uuid = new ParseUUIDPipe();

@ApiTags('challenges')
@ApiBearerAuth()
@Controller()
export class ChallengesController {
  constructor(private readonly challenges: ChallengesService) {}

  @OptionalAuth()
  @Get('challenges')
  list(@Query() q: ChallengeListQuery, @CurrentUser() user?: AuthUser) {
    return this.challenges.list(q, user);
  }

  @Get('challenges/:id')
  detail(@Param('id', uuid) id: string, @CurrentUser() user: AuthUser) {
    return this.challenges.detail(id, user);
  }

  @Get('challenges/:id/solves')
  solves(@Param('id', uuid) id: string, @CurrentUser() user: AuthUser) {
    return this.challenges.solves(id, user);
  }

  @RateLimit(LIMITS.submit)
  @Post('challenges/:id/submit')
  @HttpCode(HttpStatus.OK)
  submit(
    @Param('id', uuid) id: string,
    @Body() dto: FlagSubmitDto,
    @CurrentUser() user: AuthUser,
    @Req() req: Request,
  ) {
    return this.challenges.submit(id, dto.flag, user, req.ip);
  }

  @Post('hints/:id/unlock')
  @HttpCode(HttpStatus.OK)
  unlock(@Param('id', uuid) id: string, @CurrentUser() user: AuthUser) {
    return this.challenges.unlockHint(id, user);
  }
}

@ApiTags('author')
@ApiBearerAuth()
@Roles('AUTHOR', 'ADMIN')
@Controller('author')
export class AuthorChallengesController {
  constructor(
    private readonly author: AuthorChallengesService,
    private readonly checks: ChecksService,
  ) {}

  /** `flaghub/chal-*` images built on the Docker host (asked to the orchestrator). */
  @Get('images')
  images() {
    return this.author.images();
  }

  @Get('challenges')
  list(@CurrentUser() user: AuthUser) {
    return this.author.listMine(user);
  }

  @Post('challenges')
  create(@Body() dto: ChallengeUpsertDto, @CurrentUser() user: AuthUser) {
    return this.author.create(dto, user);
  }

  @Get('challenges/:id')
  get(@Param('id', uuid) id: string, @CurrentUser() user: AuthUser) {
    return this.author.get(id, user);
  }

  @Patch('challenges/:id')
  update(
    @Param('id', uuid) id: string,
    @Body() dto: ChallengePatchDto,
    @CurrentUser() user: AuthUser,
  ) {
    return this.author.update(id, dto, user);
  }

  @Post('challenges/:id/submit-review')
  @HttpCode(HttpStatus.OK)
  submitReview(@Param('id', uuid) id: string, @CurrentUser() user: AuthUser) {
    return this.author.submitForReview(id, user);
  }

  @Delete('challenges/:id')
  @HttpCode(HttpStatus.NO_CONTENT)
  remove(@Param('id', uuid) id: string, @CurrentUser() user: AuthUser) {
    return this.author.remove(id, user);
  }

  @Post('challenges/:id/flags')
  addFlag(
    @Param('id', uuid) id: string,
    @Body() dto: ChallengeFlagCreateDto,
    @CurrentUser() user: AuthUser,
  ) {
    return this.author.addFlag(id, dto, user);
  }

  @Patch('challenges/:id/flags/:flagId')
  updateFlag(
    @Param('id', uuid) id: string,
    @Param('flagId', uuid) flagId: string,
    @Body() dto: ChallengeFlagPatchDto,
    @CurrentUser() user: AuthUser,
  ) {
    return this.author.updateFlag(id, flagId, dto, user);
  }

  @Delete('challenges/:id/flags/:flagId')
  @HttpCode(HttpStatus.NO_CONTENT)
  removeFlag(
    @Param('id', uuid) id: string,
    @Param('flagId', uuid) flagId: string,
    @CurrentUser() user: AuthUser,
  ) {
    return this.author.removeFlag(id, flagId, user);
  }

  @Put('challenges/:id/deploy')
  setDeploy(
    @Param('id', uuid) id: string,
    @Body() dto: DeploySpecDto,
    @CurrentUser() user: AuthUser,
  ) {
    return this.author.setDeploy(id, dto, user);
  }

  @Post('challenges/:id/check')
  @HttpCode(HttpStatus.ACCEPTED)
  runCheck(@Param('id', uuid) id: string, @CurrentUser() user: AuthUser) {
    return this.checks.run(id, user);
  }

  @Get('challenges/:id/checks')
  listChecks(@Param('id', uuid) id: string, @CurrentUser() user: AuthUser) {
    return this.checks.list(id, user);
  }

  @Post('challenges/:id/hints')
  addHint(
    @Param('id', uuid) id: string,
    @Body() dto: HintUpsertDto,
    @CurrentUser() user: AuthUser,
  ) {
    return this.author.addHint(id, dto, user);
  }

  @Patch('hints/:id')
  updateHint(
    @Param('id', uuid) id: string,
    @Body() dto: HintPatchDto,
    @CurrentUser() user: AuthUser,
  ) {
    return this.author.updateHint(id, dto, user);
  }

  @Delete('hints/:id')
  @HttpCode(HttpStatus.NO_CONTENT)
  removeHint(@Param('id', uuid) id: string, @CurrentUser() user: AuthUser) {
    return this.author.removeHint(id, user);
  }
}

@ApiTags('admin')
@ApiBearerAuth()
@Roles('ADMIN')
@Controller('admin/challenges')
export class AdminChallengesController {
  constructor(
    private readonly author: AuthorChallengesService,
    private readonly importer: ChallengeImportService,
    private readonly scoring: ScoringService,
  ) {}

  /** Re-sync from CHALLENGES_DIR: `{created, updated, skipped, errors}`. */
  @Post('import')
  @HttpCode(HttpStatus.OK)
  async import(@CurrentUser() user: AuthUser) {
    const report = await this.importer.importAll(undefined, { mode: 'sync', actorId: user.id });
    await this.scoring.invalidate();
    return report;
  }

  @Post(':id/state')
  @HttpCode(HttpStatus.OK)
  setState(
    @Param('id', uuid) id: string,
    @Body() dto: AdminChallengeStateDto,
    @CurrentUser() user: AuthUser,
  ) {
    return this.author.setState(id, dto.state, user);
  }
}
