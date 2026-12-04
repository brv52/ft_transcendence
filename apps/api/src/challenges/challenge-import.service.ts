import { createHash } from 'node:crypto';
import { readdir, readFile, realpath, stat } from 'node:fs/promises';
import { basename, join, sep } from 'node:path';
import { Inject, Injectable, Logger } from '@nestjs/common';
import { type NormalizedManifest, parseChallengeManifest } from '@flaghub/shared';
import type { File as FileRow } from '@prisma/client';
import { parse as parseYaml } from 'yaml';
import { AuditService } from '../audit/audit.service';
import { APP_CONFIG } from '../config/config.module';
import type { AppConfig } from '../config/config.schema';
import { FilesService } from '../files/files.service';
import { PrismaService } from '../prisma/prisma.service';
import { deployColumns, flagRowData } from './challenge-flags';
import { FlagService, isValidFlagRegex } from './flag.service';

export const MANIFEST = 'challenge.yml';
const MANIFEST_MAX_BYTES = 64 * 1024;

export interface ImportError {
  slug: string;
  message: string;
}

export interface ImportReport {
  created: string[];
  updated: string[];
  skipped: string[];
  errors: ImportError[];
}

export interface ImportOptions {
  /** `sync` (admin re-sync) updates existing challenges; `create-only` (boot seed) leaves them. */
  mode?: 'sync' | 'create-only';
  actorId?: string;
}

class ManifestError extends Error {}

interface ResolvedFile {
  name: string;
  path: string;
  sha256: string;
}

/**
 * Challenge-as-code importer (§16.1). Each `<dir>/<slug>/challenge.yml` (schema 1 or 2) is
 * validated with zod and normalized to flags + deployment,
 * upserted by slug (static flags hashed, never stored plain), hints synced by position (keeping
 * unlocks of unchanged hints) and attachments synced by name + sha256 through the upload
 * validation pipeline. One broken challenge never blocks the others: it is reported in `errors`.
 */
@Injectable()
export class ChallengeImportService {
  private readonly logger = new Logger(ChallengeImportService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly flags: FlagService,
    private readonly files: FilesService,
    private readonly audit: AuditService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  async importAll(
    dir = this.config.CHALLENGES_DIR,
    opts: ImportOptions = {},
  ): Promise<ImportReport> {
    const report: ImportReport = { created: [], updated: [], skipped: [], errors: [] };
    let entries: string[];
    try {
      entries = (await readdir(dir, { withFileTypes: true }))
        .filter((e) => e.isDirectory() && !e.name.startsWith('.'))
        .map((e) => e.name)
        .sort();
    } catch {
      report.errors.push({ slug: '*', message: 'Challenges directory not found' });
      return report;
    }
    for (const name of entries) {
      const chDir = join(dir, name);
      if (!(await stat(join(chDir, MANIFEST)).catch(() => null))) continue;
      try {
        const outcome = await this.importOne(chDir, name, opts);
        report[outcome].push(name);
      } catch (err) {
        const message = err instanceof ManifestError ? err.message : 'Import failed';
        if (!(err instanceof ManifestError))
          this.logger.error({ err, slug: name }, 'Challenge import failed');
        report.errors.push({ slug: name, message });
      }
    }
    await this.audit.log({
      actorId: opts.actorId ?? null,
      action: 'CHALLENGE_IMPORT',
      targetType: 'Challenge',
      meta: {
        created: report.created.length,
        updated: report.updated.length,
        skipped: report.skipped.length,
        errors: report.errors.length,
      },
    });
    return report;
  }

  /** Reads and validates a manifest; the directory name must equal the slug. */
  async readManifest(chDir: string, dirName: string): Promise<NormalizedManifest> {
    const path = join(chDir, MANIFEST);
    if ((await stat(path)).size > MANIFEST_MAX_BYTES)
      throw new ManifestError(`${MANIFEST} is too large`);
    let raw: unknown;
    try {
      // maxAliasCount guards against alias-expansion ("billion laughs") documents.
      raw = parseYaml(await readFile(path, 'utf8'), { maxAliasCount: 50 });
    } catch (err) {
      throw new ManifestError(`Invalid YAML: ${(err as Error).message.split('\n')[0]}`);
    }
    const parsed = parseChallengeManifest(raw);
    if (!parsed.success) {
      const first = parsed.error.issues[0]!;
      throw new ManifestError(`${first.path.join('.') || '(root)'}: ${first.message}`);
    }
    const m = parsed.data;
    if (m.slug !== dirName)
      throw new ManifestError(`slug "${m.slug}" must match the directory name`);
    for (const f of m.flags) {
      if (f.type === 'REGEX' && !isValidFlagRegex(f.regex ?? '')) {
        const where = m.schema === 1 ? 'flag.regex' : `flags.${f.name}.regex`;
        throw new ManifestError(`${where}: unsupported by RE2 (no backreferences or lookaround)`);
      }
    }
    if (m.checker) {
      const root = await realpath(chDir);
      const real = await realpath(join(chDir, m.checker)).catch(() => null);
      if (!real || !real.startsWith(root + sep) || !(await stat(real)).isFile())
        throw new ManifestError(`checker: ${m.checker} not found in the challenge directory`);
    }
    return m;
  }

  /** Resolves attachment paths, refusing anything that escapes the challenge dir (symlinks too). */
  private async resolveFiles(chDir: string, paths: string[]): Promise<ResolvedFile[]> {
    const root = await realpath(chDir);
    const out: ResolvedFile[] = [];
    for (const rel of paths) {
      const real = await realpath(join(chDir, rel)).catch(() => {
        throw new ManifestError(`files: ${rel} not found`);
      });
      if (!real.startsWith(root + sep))
        throw new ManifestError(`files: ${rel} is outside the challenge directory`);
      if (!(await stat(real)).isFile())
        throw new ManifestError(`files: ${rel} is not a regular file`);
      const name = basename(rel);
      if (out.some((f) => f.name === name))
        throw new ManifestError(`files: duplicate file name ${name}`);
      out.push({
        name,
        path: real,
        sha256: createHash('sha256')
          .update(await readFile(real))
          .digest('hex'),
      });
    }
    return out;
  }

  private async authorId(username: string | undefined): Promise<string | null> {
    if (username) {
      const u = await this.prisma.user.findUnique({ where: { username }, select: { id: true } });
      if (u) return u.id;
    }
    const admin = await this.prisma.user.findFirst({
      where: { role: 'ADMIN' },
      orderBy: { createdAt: 'asc' },
      select: { id: true },
    });
    return admin?.id ?? null;
  }

  private async importOne(
    chDir: string,
    dirName: string,
    opts: ImportOptions,
  ): Promise<'created' | 'updated' | 'skipped'> {
    const m = await this.readManifest(chDir, dirName);
    const existing = await this.prisma.challenge.findUnique({
      where: { slug: m.slug },
      include: {
        hints: { orderBy: [{ order: 'asc' }, { id: 'asc' }] },
        files: { include: { file: true } },
        flags: { include: { _count: { select: { solves: true } } } },
      },
    });
    if (existing && opts.mode === 'create-only') return 'skipped';

    const category = await this.prisma.category.findUnique({ where: { slug: m.category } });
    if (!category) throw new ManifestError(`category "${m.category}" does not exist`);
    const files = await this.resolveFiles(chDir, m.files);
    const authorId = await this.authorId(m.author);
    const flagRows = m.flags.map((f) => flagRowData(f, this.flags));
    const removed = (existing?.flags ?? []).filter((f) => !flagRows.some((r) => r.name === f.name));
    const locked = removed.find((f) => f._count.solves > 0);
    if (locked) throw new ManifestError(`flags: "${locked.name}" has solves and cannot be removed`);

    const data = {
      title: m.title,
      description: m.description,
      categoryId: category.id,
      difficulty: m.difficulty,
      flagPrefix: m.flagPrefix,
      ...deployColumns(m.deploy),
    };

    // The imported state applies on creation only: a re-sync never un-publishes or re-publishes.
    const challenge = await this.prisma.$transaction(async (tx) => {
      const c = existing
        ? await tx.challenge.update({ where: { id: existing.id }, data })
        : await tx.challenge.create({
            data: {
              ...data,
              slug: m.slug,
              authorId,
              state: m.state,
              publishedAt: m.state === 'PUBLISHED' ? new Date() : null,
            },
          });
      // Flags are matched by name, so solves survive a re-sync.
      await tx.challengeFlag.deleteMany({ where: { id: { in: removed.map((f) => f.id) } } });
      for (const row of flagRows) {
        await tx.challengeFlag.upsert({
          where: { challengeId_name: { challengeId: c.id, name: row.name } },
          create: { ...row, challengeId: c.id },
          update: row,
        });
      }
      return c;
    });

    await this.syncHints(challenge.id, existing?.hints ?? [], m.hints);
    await this.syncFiles(challenge.id, existing?.files.map((f) => f.file) ?? [], files, authorId);
    return existing ? 'updated' : 'created';
  }

  /** Position-based sync: hint i is updated in place, so unlocks survive wording fixes. */
  private async syncHints(
    challengeId: string,
    current: { id: string }[],
    wanted: { content: string; cost: number }[],
  ): Promise<void> {
    await this.prisma.$transaction([
      ...wanted.map((h, order) =>
        current[order]
          ? this.prisma.hint.update({ where: { id: current[order].id }, data: { ...h, order } })
          : this.prisma.hint.create({ data: { ...h, order, challengeId } }),
      ),
      this.prisma.hint.deleteMany({
        where: { id: { in: current.slice(wanted.length).map((h) => h.id) } },
      }),
    ]);
  }

  /** Files are matched by name + sha256: unchanged files keep their id (and download URL). */
  private async syncFiles(
    challengeId: string,
    current: FileRow[],
    wanted: ResolvedFile[],
    ownerId: string | null,
  ): Promise<void> {
    const key = (f: { name?: string; originalName?: string; sha256: string }) =>
      `${f.name ?? f.originalName}:${f.sha256}`;
    const keep = new Set(wanted.map(key));
    const have = new Set(current.map(key));
    for (const f of wanted.filter((w) => !have.has(key(w)))) {
      let row;
      try {
        row = await this.files.storeFromPath('CHALLENGE_ATTACHMENT', f.path, f.name, ownerId);
      } catch {
        throw new ManifestError(`files: ${f.name} was rejected by the upload rules`);
      }
      await this.prisma.challengeFile.create({ data: { challengeId, fileId: row.id } });
    }
    for (const f of current.filter((c) => !keep.has(key(c)))) {
      await this.files.remove(f);
    }
  }
}
