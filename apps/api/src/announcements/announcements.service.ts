import { Injectable } from '@nestjs/common';
import type { AnnouncementCreateDto, AnnouncementPayload } from '@flaghub/shared';
import type { Announcement } from '@prisma/client';
import { AuditService } from '../audit/audit.service';
import type { AuthUser } from '../auth/auth.types';
import { AppException } from '../common/errors/app.exception';
import { PrismaService } from '../prisma/prisma.service';
import { RealtimeService } from '../realtime/realtime.service';

const toView = (a: Announcement): AnnouncementPayload => ({
  id: a.id,
  title: a.title,
  body: a.body,
  createdAt: a.createdAt.toISOString(),
});

/** Admin → everyone (P8.5): stored for the public list, pushed live to every connected socket. */
@Injectable()
export class AnnouncementsService {
  static readonly LIST_LIMIT = 50;

  constructor(
    private readonly prisma: PrismaService,
    private readonly realtime: RealtimeService,
    private readonly audit: AuditService,
  ) {}

  async list(): Promise<AnnouncementPayload[]> {
    const rows = await this.prisma.announcement.findMany({
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: AnnouncementsService.LIST_LIMIT,
    });
    return rows.map(toView);
  }

  async create(dto: AnnouncementCreateDto, actor: AuthUser): Promise<AnnouncementPayload> {
    const a = await this.prisma.announcement.create({ data: dto });
    const view = toView(a);
    this.realtime.toAll('announcement:new', view);
    await this.audit.log({
      actorId: actor.id,
      action: 'ANNOUNCEMENT_CREATE',
      targetType: 'Announcement',
      targetId: a.id,
      meta: { title: a.title },
    });
    return view;
  }

  async remove(id: string, actor: AuthUser): Promise<void> {
    const { count } = await this.prisma.announcement.deleteMany({ where: { id } });
    if (count === 0) throw AppException.notFound('Announcement not found');
    await this.audit.log({
      actorId: actor.id,
      action: 'ANNOUNCEMENT_DELETE',
      targetType: 'Announcement',
      targetId: id,
    });
  }
}
