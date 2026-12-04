import { Controller, Get, Query } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { QueryBool } from '@flaghub/shared';
import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';
import type { AuthUser } from '../auth/auth.types';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { OptionalAuth } from '../auth/decorators/public.decorator';
import { ScoringService } from './scoring.service';

class BoardQuery extends createZodDto(z.object({ live: QueryBool.optional() })) {}
class GraphQuery extends createZodDto(
  z.object({ top: z.coerce.number().int().min(1).max(50).default(10), live: QueryBool.optional() }),
) {}

@ApiTags('scoreboard')
@OptionalAuth()
@Controller('scoreboard')
export class ScoringController {
  constructor(private readonly scoring: ScoringService) {}

  /** `?live=1` bypasses the freeze for admins; ignored for everyone else. */
  @Get()
  board(@Query() q: BoardQuery, @CurrentUser() user?: AuthUser) {
    return this.scoring.board(!!q.live && user?.role === 'ADMIN');
  }

  @Get('graph')
  graph(@Query() q: GraphQuery, @CurrentUser() user?: AuthUser) {
    return this.scoring.graph(q.top, !!q.live && user?.role === 'ADMIN');
  }
}
