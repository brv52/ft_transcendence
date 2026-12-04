import { Global, Module } from '@nestjs/common';
import { AchievementsService } from './achievements.service';
import { GamificationController } from './gamification.controller';
import { GamificationService } from './gamification.service';

@Global()
@Module({
  controllers: [GamificationController],
  providers: [AchievementsService, GamificationService],
  exports: [AchievementsService],
})
export class AchievementsModule {}
