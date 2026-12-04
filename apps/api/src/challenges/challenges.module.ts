import { Module } from '@nestjs/common';
import { FileStorageModule } from '../files/file-storage.module';
import { TeamsModule } from '../teams/teams.module';
import { ChallengeImportService } from './challenge-import.service';
import { AuthorChallengesService } from './author-challenges.service';
import {
  AdminChallengesController,
  AuthorChallengesController,
  ChallengesController,
} from './challenges.controller';
import { ChallengesService } from './challenges.service';
import { ChecksService } from './checks.service';
import { FlagService } from './flag.service';

@Module({
  imports: [TeamsModule, FileStorageModule],
  controllers: [ChallengesController, AuthorChallengesController, AdminChallengesController],
  providers: [
    ChallengesService,
    AuthorChallengesService,
    FlagService,
    ChallengeImportService,
    ChecksService,
  ],
  exports: [ChallengesService, AuthorChallengesService, FlagService],
})
export class ChallengesModule {}
