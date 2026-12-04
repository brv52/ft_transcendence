import { Controller, Get, Param, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { LeaderboardQuery as LeaderboardQuerySchema } from '@flaghub/shared';
import { createZodDto } from 'nestjs-zod';
import type { AuthUser } from '../auth/auth.types';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { Public } from '../auth/decorators/public.decorator';
import { GamificationService } from './gamification.service';

class LeaderboardQuery extends createZodDto(LeaderboardQuerySchema) {}

@ApiTags('gamification')
@Controller()
export class GamificationController {
  constructor(private readonly gamification: GamificationService) {}

  @Public()
  @Get('achievements')
  achievements() {
    return this.gamification.achievements();
  }

  @Public()
  @Get('leaderboard/users')
  leaderboard(@Query() q: LeaderboardQuery) {
    return this.gamification.leaderboard(q);
  }

  @ApiBearerAuth()
  @Get('users/me/progress')
  progress(@CurrentUser() user: AuthUser) {
    return this.gamification.progress(user.id);
  }

  @Public()
  @Get('users/:username/achievements')
  userAchievements(@Param('username') username: string) {
    return this.gamification.userAchievements(username);
  }
}
