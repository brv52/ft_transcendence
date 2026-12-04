import {
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
  Res,
  StreamableFile,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { ApiBearerAuth, ApiBody, ApiConsumes, ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import type { AuthUser } from '../auth/auth.types';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { OptionalAuth } from '../auth/decorators/public.decorator';
import { Roles } from '../auth/decorators/roles.decorator';
import { AuthorChallengesService } from '../challenges/author-challenges.service';
import { TeamCaptainGuard } from '../teams/team.guards';
import { FilesService, type TempUpload } from './files.service';
import { UploadFile } from './upload.interceptor';

const uuid = new ParseUUIDPipe();
const multipart = {
  schema: {
    type: 'object',
    properties: { file: { type: 'string', format: 'binary' } },
    required: ['file'],
  },
};

@ApiTags('files')
@Controller()
export class FilesController {
  constructor(
    private readonly files: FilesService,
    private readonly challenges: AuthorChallengesService,
  ) {}

  // ---- Download -------------------------------------------------------------------------------

  @OptionalAuth()
  @Get('files/:id')
  async download(
    @Param('id', uuid) id: string,
    @Res({ passthrough: true }) res: Response,
    @CurrentUser() user?: AuthUser,
  ) {
    const { stream, headers } = await this.files.open(id, user);
    res.set(headers);
    return new StreamableFile(stream);
  }

  @OptionalAuth()
  @Get('files/:id/meta')
  meta(@Param('id', uuid) id: string, @CurrentUser() user?: AuthUser) {
    return this.files.meta(id, user);
  }

  @ApiBearerAuth()
  @Delete('files/:id')
  @HttpCode(HttpStatus.NO_CONTENT)
  remove(@Param('id', uuid) id: string, @CurrentUser() user: AuthUser) {
    return this.files.delete(id, user);
  }

  // ---- Avatars --------------------------------------------------------------------------------

  @ApiBearerAuth()
  @ApiConsumes('multipart/form-data')
  @ApiBody(multipart)
  @UseInterceptors(UploadFile('USER_AVATAR'))
  @Put('users/me/avatar')
  setMyAvatar(@CurrentUser() user: AuthUser, @UploadedFile() file?: TempUpload) {
    return this.files.setUserAvatar(user.id, file);
  }

  @ApiBearerAuth()
  @Delete('users/me/avatar')
  @HttpCode(HttpStatus.NO_CONTENT)
  clearMyAvatar(@CurrentUser() user: AuthUser) {
    return this.files.clearUserAvatar(user.id);
  }

  @ApiBearerAuth()
  @ApiConsumes('multipart/form-data')
  @ApiBody(multipart)
  @UseGuards(TeamCaptainGuard)
  @UseInterceptors(UploadFile('TEAM_AVATAR'))
  @Put('teams/:id/avatar')
  setTeamAvatar(
    @Param('id', uuid) id: string,
    @CurrentUser() user: AuthUser,
    @UploadedFile() file?: TempUpload,
  ) {
    return this.files.setTeamAvatar(id, file, user);
  }

  @ApiBearerAuth()
  @UseGuards(TeamCaptainGuard)
  @Delete('teams/:id/avatar')
  @HttpCode(HttpStatus.NO_CONTENT)
  clearTeamAvatar(@Param('id', uuid) id: string) {
    return this.files.clearTeamAvatar(id);
  }

  // ---- Challenge attachments ------------------------------------------------------------------

  @ApiBearerAuth()
  @ApiConsumes('multipart/form-data')
  @ApiBody(multipart)
  @Roles('AUTHOR', 'ADMIN')
  @UseInterceptors(UploadFile('CHALLENGE_ATTACHMENT'))
  @Post('author/challenges/:id/files')
  async attach(
    @Param('id', uuid) id: string,
    @CurrentUser() user: AuthUser,
    @UploadedFile() file?: TempUpload,
  ) {
    await this.challenges.manageable(id, user, true);
    return this.files.attach(id, file, user);
  }

  @ApiBearerAuth()
  @Roles('AUTHOR', 'ADMIN')
  @Delete('author/challenges/:id/files/:fileId')
  @HttpCode(HttpStatus.NO_CONTENT)
  async detach(
    @Param('id', uuid) id: string,
    @Param('fileId', uuid) fileId: string,
    @CurrentUser() user: AuthUser,
  ) {
    await this.challenges.manageable(id, user, true);
    return this.files.detach(id, fileId, user);
  }
}
