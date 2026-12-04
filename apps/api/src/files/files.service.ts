import { createHash, randomUUID } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { copyFile, mkdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { Inject, Injectable, Logger, type OnModuleInit } from '@nestjs/common';
import { FILE_RULES, type FileKind, INLINE_MIMES, sanitizeFilename } from '@flaghub/shared';
import type { File as FileRow } from '@prisma/client';
import sharp from 'sharp';
import { AuditService } from '../audit/audit.service';
import type { AuthUser } from '../auth/auth.types';
import { AppException } from '../common/errors/app.exception';
import { APP_CONFIG } from '../config/config.module';
import type { AppConfig } from '../config/config.schema';
import { PrismaService } from '../prisma/prisma.service';
import { validateUpload } from './file-detect';

/** A file written by multer to the temp directory. */
export interface TempUpload {
  path: string;
  originalname: string;
  size: number;
}

const AVATAR_SIZE = 256;

export const fileMeta = (f: FileRow) => ({
  id: f.id,
  originalName: f.originalName,
  mime: f.mime,
  size: f.size,
  sha256: f.sha256,
  createdAt: f.createdAt.toISOString(),
});

/** RFC 6266 Content-Disposition with an ASCII fallback and the UTF-8 name. */
export function contentDisposition(name: string, inline: boolean): string {
  const safe = sanitizeFilename(name);
  const ascii = safe.replace(/[^\x20-\x7e]/g, '_').replace(/[\\"]/g, '_');
  return `${inline ? 'inline' : 'attachment'}; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(safe)}`;
}

/**
 * Upload pipeline (§12.6): multer temp file → validation → (avatars: sharp re-encode) → stored
 * under UPLOADS_DIR/<uuid>. Files are never served from a static root.
 */
@Injectable()
export class FilesService implements OnModuleInit {
  private readonly logger = new Logger(FilesService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  get tmpDir(): string {
    return join(this.config.UPLOADS_DIR, '.tmp');
  }

  async onModuleInit(): Promise<void> {
    await mkdir(this.tmpDir, { recursive: true }).catch((err: unknown) =>
      this.logger.warn({ err }, 'Cannot create the uploads temp directory'),
    );
  }

  private pathOf(storageKey: string): string {
    return join(this.config.UPLOADS_DIR, storageKey);
  }

  /** Validates and stores an upload; the temp file is always removed. */
  async store(
    kind: FileKind,
    upload: TempUpload | undefined,
    ownerId: string | null,
  ): Promise<FileRow> {
    if (!upload)
      throw AppException.badRequest('A file is required', [
        { path: ['file'], message: 'Required' },
      ]);
    const storageKey = randomUUID();
    const dest = this.pathOf(storageKey);
    try {
      const check = await validateUpload(
        upload.path,
        upload.originalname,
        upload.size,
        FILE_RULES[kind],
      );
      if (!check.ok) {
        throw AppException.badRequest('File rejected', [{ path: ['file'], message: check.reason }]);
      }
      let mime = check.mime;
      let originalName = sanitizeFilename(upload.originalname);
      if (kind === 'USER_AVATAR' || kind === 'TEAM_AVATAR') {
        // Re-encoding strips EXIF/metadata and neutralizes polyglot payloads.
        const out = await sharp(upload.path, { limitInputPixels: 40_000_000 })
          .rotate()
          .resize(AVATAR_SIZE, AVATAR_SIZE, { fit: 'cover' })
          .webp({ quality: 85 })
          .toBuffer()
          .catch(() => {
            throw AppException.badRequest('File rejected', [
              { path: ['file'], message: 'INVALID_IMAGE' },
            ]);
          });
        await writeFile(dest, out, { mode: 0o640 });
        mime = 'image/webp';
        originalName = 'avatar.webp';
      } else {
        await rename(upload.path, dest);
      }
      const bytes = await readFile(dest);
      return await this.prisma.file.create({
        data: {
          kind,
          ownerId,
          originalName,
          mime,
          size: bytes.length,
          sha256: createHash('sha256').update(bytes).digest('hex'),
          storageKey,
        },
      });
    } catch (err) {
      await rm(dest, { force: true });
      throw err;
    } finally {
      await rm(upload.path, { force: true });
    }
  }

  /** Stores a file from a local path (importer); the source is copied, never moved. */
  async storeFromPath(
    kind: FileKind,
    srcPath: string,
    name: string,
    ownerId: string | null,
  ): Promise<FileRow> {
    await mkdir(this.tmpDir, { recursive: true });
    const tmp = join(this.tmpDir, randomUUID());
    await copyFile(srcPath, tmp);
    const { size } = await stat(tmp);
    return this.store(kind, { path: tmp, originalname: name, size }, ownerId);
  }

  async get(id: string): Promise<FileRow> {
    const f = await this.prisma.file.findUnique({ where: { id } });
    if (!f) throw AppException.notFound('File not found');
    return f;
  }

  /**
   * Access rules: avatars are public; attachments need a logged-in user and a PUBLISHED challenge,
   * or the uploader/author/admin. Unauthorized access answers 404 (no existence oracle).
   */
  async authorize(f: FileRow, user?: AuthUser): Promise<void> {
    if (f.kind !== 'CHALLENGE_ATTACHMENT') return;
    if (!user) throw AppException.notFound('File not found');
    if (user.role === 'ADMIN' || f.ownerId === user.id) return;
    const link = await this.prisma.challengeFile.findFirst({
      where: { fileId: f.id, challenge: { OR: [{ state: 'PUBLISHED' }, { authorId: user.id }] } },
    });
    if (!link) throw AppException.notFound('File not found');
  }

  async open(id: string, user?: AuthUser) {
    const f = await this.get(id);
    await this.authorize(f, user);
    const path = this.pathOf(f.storageKey);
    await stat(path).catch(() => {
      throw AppException.notFound('File not found');
    });
    const inline = INLINE_MIMES.includes(f.mime);
    return {
      file: f,
      stream: createReadStream(path),
      headers: {
        'Content-Type': f.mime === 'text/plain' ? 'text/plain; charset=utf-8' : f.mime,
        'Content-Length': String(f.size),
        'Content-Disposition': contentDisposition(f.originalName, inline),
        'X-Content-Type-Options': 'nosniff',
        'Content-Security-Policy': "default-src 'none'; sandbox",
        'Cache-Control':
          f.kind === 'CHALLENGE_ATTACHMENT'
            ? 'private, max-age=300'
            : 'public, max-age=86400, immutable',
      },
    };
  }

  async meta(id: string, user?: AuthUser) {
    const f = await this.get(id);
    await this.authorize(f, user);
    return fileMeta(f);
  }

  /** Removes the row (relations cascade / set null) and the stored bytes. */
  async delete(id: string, user: AuthUser): Promise<void> {
    const f = await this.get(id);
    if (user.role !== 'ADMIN' && f.ownerId !== user.id)
      throw AppException.notFound('File not found');
    await this.remove(f);
    await this.audit.log({
      actorId: user.id,
      action: 'FILE_DELETE',
      targetType: 'File',
      targetId: id,
      meta: { kind: f.kind },
    });
  }

  async remove(f: FileRow): Promise<void> {
    await this.prisma.file.delete({ where: { id: f.id } });
    await rm(this.pathOf(f.storageKey), { force: true });
  }

  // ---- Avatars --------------------------------------------------------------------------------

  async setUserAvatar(userId: string, upload: TempUpload | undefined) {
    const file = await this.store('USER_AVATAR', upload, userId);
    const before = await this.prisma.user.findUniqueOrThrow({
      where: { id: userId },
      include: { avatarFile: true },
    });
    await this.prisma.user.update({ where: { id: userId }, data: { avatarFileId: file.id } });
    if (before.avatarFile) await this.remove(before.avatarFile);
    return { avatarUrl: `/api/v1/files/${file.id}` };
  }

  async clearUserAvatar(userId: string): Promise<void> {
    const u = await this.prisma.user.findUniqueOrThrow({
      where: { id: userId },
      include: { avatarFile: true },
    });
    if (u.avatarFile) await this.remove(u.avatarFile);
  }

  async setTeamAvatar(teamId: string, upload: TempUpload | undefined, actor: AuthUser) {
    const team = await this.prisma.team.findUnique({
      where: { id: teamId },
      include: { avatarFile: true },
    });
    if (!team) throw AppException.notFound('Team not found');
    const file = await this.store('TEAM_AVATAR', upload, actor.id);
    await this.prisma.team.update({ where: { id: teamId }, data: { avatarFileId: file.id } });
    if (team.avatarFile) await this.remove(team.avatarFile);
    return { avatarUrl: `/api/v1/files/${file.id}` };
  }

  async clearTeamAvatar(teamId: string): Promise<void> {
    const team = await this.prisma.team.findUnique({
      where: { id: teamId },
      include: { avatarFile: true },
    });
    if (!team) throw AppException.notFound('Team not found');
    if (team.avatarFile) await this.remove(team.avatarFile);
  }

  // ---- Challenge attachments ------------------------------------------------------------------

  async attach(challengeId: string, upload: TempUpload | undefined, actor: AuthUser) {
    const file = await this.store('CHALLENGE_ATTACHMENT', upload, actor.id);
    await this.prisma.challengeFile.create({ data: { challengeId, fileId: file.id } });
    await this.audit.log({
      actorId: actor.id,
      action: 'CHALLENGE_FILE_ADD',
      targetType: 'Challenge',
      targetId: challengeId,
      meta: { fileId: file.id },
    });
    return { ...fileMeta(file), url: `/api/v1/files/${file.id}` };
  }

  async detach(challengeId: string, fileId: string, actor: AuthUser): Promise<void> {
    const link = await this.prisma.challengeFile.findUnique({
      where: { challengeId_fileId: { challengeId, fileId } },
      include: { file: true },
    });
    if (!link) throw AppException.notFound('File not found');
    await this.remove(link.file);
    await this.audit.log({
      actorId: actor.id,
      action: 'CHALLENGE_FILE_REMOVE',
      targetType: 'Challenge',
      targetId: challengeId,
      meta: { fileId },
    });
  }
}
