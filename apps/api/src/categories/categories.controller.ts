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
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { CategoryUpsertDto as CategoryUpsertSchema } from '@flaghub/shared';
import { createZodDto } from 'nestjs-zod';
import type { AuthUser } from '../auth/auth.types';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { Public } from '../auth/decorators/public.decorator';
import { Roles } from '../auth/decorators/roles.decorator';
import { CategoriesService } from './categories.service';

class CategoryCreateDto extends createZodDto(CategoryUpsertSchema) {}
class CategoryPatchDto extends createZodDto(
  CategoryUpsertSchema.partial()
    .strict()
    .refine((v) => Object.keys(v).length > 0, { message: 'Nothing to update' }),
) {}

@ApiTags('categories')
@Controller()
export class CategoriesController {
  constructor(private readonly categories: CategoriesService) {}

  @Public()
  @Get('categories')
  list() {
    return this.categories.list();
  }

  @ApiBearerAuth()
  @Roles('ADMIN')
  @Post('admin/categories')
  create(@Body() dto: CategoryCreateDto, @CurrentUser() actor: AuthUser) {
    return this.categories.create(dto, actor);
  }

  @ApiBearerAuth()
  @Roles('ADMIN')
  @Patch('admin/categories/:id')
  update(
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: CategoryPatchDto,
    @CurrentUser() actor: AuthUser,
  ) {
    return this.categories.update(id, dto, actor);
  }

  @ApiBearerAuth()
  @Roles('ADMIN')
  @Delete('admin/categories/:id')
  @HttpCode(HttpStatus.NO_CONTENT)
  remove(@Param('id', new ParseUUIDPipe()) id: string, @CurrentUser() actor: AuthUser) {
    return this.categories.remove(id, actor);
  }
}
