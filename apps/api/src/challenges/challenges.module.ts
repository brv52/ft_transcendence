import { Module } from '@nestjs/common';
import { TeamsModule } from '../teams/teams.module';
import { AuthorChallengesService } from './author-challenges.service';
import {
  AdminChallengesController,
  AuthorChallengesController,
  ChallengesController,
} from './challenges.controller';
import { ChallengesService } from './challenges.service';
import { FlagService } from './flag.service';

@Module({
  imports: [TeamsModule],
  controllers: [ChallengesController, AuthorChallengesController, AdminChallengesController],
  providers: [ChallengesService, AuthorChallengesService, FlagService],
  exports: [ChallengesService, AuthorChallengesService, FlagService],
})
export class ChallengesModule {}
