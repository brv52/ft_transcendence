import { Injectable } from '@nestjs/common';
import { categoryMasterAchievement, type CategoryUpsertDto } from '@flaghub/shared';
import { AuditService } from '../audit/audit.service';
import type { AuthUser } from '../auth/auth.types';
import { AppException } from '../common/errors/app.exception';
import { PrismaService } from '../prisma/prisma.service';
import { isUniqueViolation } from '../prisma/transactions';

@Injectable()
export class CategoriesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  private conflict(err: unknown): never {
    for (const field of ['slug', 'name'] as const) {
      if (isUniqueViolation(err, field)) {
        throw AppException.conflict(`This ${field} is already used`, [
          { path: [field], message: 'Already used' },
        ]);
      }
    }
    throw err;
  }

  /** Public list with the number of published challenges per category. */
  async list() {
    const rows = await this.prisma.category.findMany({
      orderBy: [{ order: 'asc' }, { name: 'asc' }],
      include: { _count: { select: { challenges: { where: { state: 'PUBLISHED' } } } } },
    });
    return rows.map(({ _count, ...c }) => ({ ...c, challengeCount: _count.challenges }));
  }

  /** Creates the category and its CATEGORY_MASTER achievement. */
  async create(dto: CategoryUpsertDto, actor: AuthUser) {
    try {
      const c = await this.prisma.category.create({ data: dto });
      const { code, ...ach } = categoryMasterAchievement(c);
      await this.prisma.achievement.upsert({
        where: { code },
        create: { code, ...ach },
        update: ach,
      });
      await this.audit.log({
        actorId: actor.id,
        action: 'CATEGORY_CREATE',
        targetType: 'Category',
        targetId: c.id,
      });
      return c;
    } catch (err) {
      this.conflict(err);
    }
  }

  async update(id: string, dto: Partial<CategoryUpsertDto>, actor: AuthUser) {
    if (!(await this.prisma.category.findUnique({ where: { id } })))
      throw AppException.notFound('Category not found');
    try {
      const c = await this.prisma.category.update({ where: { id }, data: dto });
      await this.audit.log({
        actorId: actor.id,
        action: 'CATEGORY_UPDATE',
        targetType: 'Category',
        targetId: id,
        meta: { fields: Object.keys(dto) },
      });
      return c;
    } catch (err) {
      this.conflict(err);
    }
  }

  /** Refuses to delete a category that still has challenges (they would be orphaned). */
  async remove(id: string, actor: AuthUser): Promise<void> {
    const c = await this.prisma.category.findUnique({
      where: { id },
      include: { _count: { select: { challenges: true } } },
    });
    if (!c) throw AppException.notFound('Category not found');
    if (c._count.challenges > 0)
      throw AppException.conflict('Move or delete the challenges of this category first');
    await this.prisma.category.delete({ where: { id } });
    await this.audit.log({
      actorId: actor.id,
      action: 'CATEGORY_DELETE',
      targetType: 'Category',
      targetId: id,
      meta: { slug: c.slug },
    });
  }
}
