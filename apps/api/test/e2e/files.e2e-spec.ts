import { existsSync } from 'node:fs';
import { join } from 'node:path';
import sharp from 'sharp';
import { createTestApp, type TestApp } from '../helpers/app';
import { category, seedChallenge } from '../helpers/challenges';
import { actor, type Actor, teamActor } from '../helpers/users';

const PE = Buffer.concat([
  Buffer.from('4d5a90000300000004000000ffff0000', 'hex'),
  Buffer.alloc(256),
]);

async function jpegWithExif(w = 800, h = 600): Promise<Buffer> {
  return sharp({ create: { width: w, height: h, channels: 3, background: '#0a0' } })
    .jpeg()
    .withMetadata({ exif: { IFD0: { Copyright: 'SECRET-GPS-OWNER' } } })
    .toBuffer();
}

describe('Files & avatars (e2e)', () => {
  let t: TestApp;
  const uploads = () => process.env.UPLOADS_DIR!;

  beforeAll(async () => {
    t = await createTestApp();
  });
  beforeEach(() => t.reset());
  afterAll(() => t.close());

  const binary = (res: { headers: Record<string, string> }) => res.headers['content-type'];
  const getRaw = (url: string, auth: Record<string, string> = {}) =>
    t
      .http()
      .get(url)
      .set(auth)
      .buffer(true)
      .parse((r, cb) => {
        const chunks: Buffer[] = [];
        r.on('data', (c: Buffer) => chunks.push(c));
        r.on('end', () => cb(null, Buffer.concat(chunks)));
      });

  describe('user avatar', () => {
    it('re-encodes to a 256×256 webp without metadata and serves it publicly', async () => {
      const a = await actor(t, 'alice');
      const res = await t
        .http()
        .put('/api/v1/users/me/avatar')
        .set(a.auth)
        .attach('file', await jpegWithExif(), 'me.jpg')
        .expect(200);
      expect(res.body.avatarUrl).toMatch(/^\/api\/v1\/files\/[0-9a-f-]{36}$/);
      const img = await getRaw(res.body.avatarUrl).expect(200);
      expect(binary(img)).toBe('image/webp');
      expect(img.headers['x-content-type-options']).toBe('nosniff');
      expect(img.headers['content-disposition']).toMatch(/^inline/);
      const meta = await sharp(img.body as Buffer).metadata();
      expect(meta).toMatchObject({ format: 'webp', width: 256, height: 256 });
      expect(meta.exif).toBeUndefined();
      expect((img.body as Buffer).includes(Buffer.from('SECRET-GPS-OWNER'))).toBe(false);
      const me = await t.http().get('/api/v1/auth/me').set(a.auth).expect(200);
      expect(me.body.user.avatarUrl).toBe(res.body.avatarUrl);
    });

    it('replacing deletes the previous file from DB and disk; DELETE reverts to default', async () => {
      const a = await actor(t, 'alice');
      const first = await t
        .http()
        .put('/api/v1/users/me/avatar')
        .set(a.auth)
        .attach('file', await jpegWithExif(), 'a.jpg')
        .expect(200);
      const firstRow = await t.prisma.file.findUniqueOrThrow({
        where: { id: first.body.avatarUrl.split('/').pop() },
      });
      await t
        .http()
        .put('/api/v1/users/me/avatar')
        .set(a.auth)
        .attach('file', await jpegWithExif(64, 64), 'b.jpg')
        .expect(200);
      expect(await t.prisma.file.findUnique({ where: { id: firstRow.id } })).toBeNull();
      expect(existsSync(join(uploads(), firstRow.storageKey))).toBe(false);
      await t.http().delete('/api/v1/users/me/avatar').set(a.auth).expect(204);
      expect(
        (await t.prisma.user.findUniqueOrThrow({ where: { id: a.user.id } })).avatarFileId,
      ).toBeNull();
      expect(await t.prisma.file.count()).toBe(0);
    });

    it('rejects a renamed .exe, non-images, oversized and missing files; leaves no temp files', async () => {
      const a = await actor(t, 'alice');
      const exe = await t
        .http()
        .put('/api/v1/users/me/avatar')
        .set(a.auth)
        .attach('file', PE, 'cute.png')
        .expect(400);
      expect(exe.body.details).toEqual([{ path: ['file'], message: 'TYPE_NOT_ALLOWED' }]);
      await t
        .http()
        .put('/api/v1/users/me/avatar')
        .set(a.auth)
        .attach('file', Buffer.from('hello'), 'a.txt')
        .expect(400);
      await t
        .http()
        .put('/api/v1/users/me/avatar')
        .set(a.auth)
        .attach('file', Buffer.alloc(2 * 1024 * 1024 + 10, 1), 'big.png')
        .expect(413);
      await t.http().put('/api/v1/users/me/avatar').set(a.auth).expect(400);
      // a corrupt image that passes magic bytes but cannot be decoded
      const fakePng = Buffer.concat([
        Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex'),
        Buffer.alloc(64),
      ]);
      await t
        .http()
        .put('/api/v1/users/me/avatar')
        .set(a.auth)
        .attach('file', fakePng, 'x.png')
        .expect(400);
      expect(await t.prisma.file.count()).toBe(0);
      const { readdirSync } = await import('node:fs');
      expect(readdirSync(join(uploads(), '.tmp'))).toEqual([]);
    });

    it('requires authentication', async () => {
      await t
        .http()
        .put('/api/v1/users/me/avatar')
        .attach('file', await jpegWithExif(), 'a.jpg')
        .expect(401);
    });
  });

  describe('team avatar', () => {
    it('captain only; replacing removes the old file', async () => {
      const cap = await teamActor(t, 'alice');
      const member = await actor(t, 'bob');
      await t
        .http()
        .post('/api/v1/teams/join')
        .set(member.auth)
        .send({ inviteCode: cap.inviteCode })
        .expect(200);
      await t
        .http()
        .put(`/api/v1/teams/${cap.teamId}/avatar`)
        .set(member.auth)
        .attach('file', await jpegWithExif(), 'a.jpg')
        .expect(403);
      const res = await t
        .http()
        .put(`/api/v1/teams/${cap.teamId}/avatar`)
        .set(cap.auth)
        .attach('file', await jpegWithExif(), 'a.jpg')
        .expect(200);
      const team = (await t.http().get('/api/v1/teams?q=alice').expect(200)).body.items[0];
      expect(team.avatarUrl).toBe(res.body.avatarUrl);
      await t
        .http()
        .put(`/api/v1/teams/${cap.teamId}/avatar`)
        .set(cap.auth)
        .attach('file', await jpegWithExif(), 'b.jpg')
        .expect(200);
      expect(await t.prisma.file.count()).toBe(1);
      await t.http().delete(`/api/v1/teams/${cap.teamId}/avatar`).set(cap.auth).expect(204);
      expect(await t.prisma.file.count()).toBe(0);
    });
  });

  describe('challenge attachments', () => {
    let author: Actor;
    let catId: string;
    beforeEach(async () => {
      author = await actor(t, 'author', { role: 'AUTHOR' });
      catId = (await category(t)).id;
    });

    const upload = (chId: string, buf: Buffer, name: string, who: Actor = author) =>
      t
        .http()
        .post(`/api/v1/author/challenges/${chId}/files`)
        .set(who.auth)
        .attach('file', buf, name);

    it('stores attachments as-is with sha256; access follows the challenge state', async () => {
      const ch = await seedChallenge(t, {
        state: 'DRAFT',
        authorId: author.user.id,
        categoryId: catId,
      });
      const res = await upload(ch.id, PE, 'crackme.exe').expect(201);
      expect(res.body).toMatchObject({
        originalName: 'crackme.exe',
        mime: 'application/x-msdownload',
        size: PE.length,
        sha256: expect.stringMatching(/^[0-9a-f]{64}$/),
      });
      const url = res.body.url as string;
      const player = await teamActor(t, 'player');
      // draft: hidden from players (404, no existence oracle) and guests; visible to the author
      await t.http().get(url).set(player.auth).expect(404);
      await t.http().get(url).expect(404);
      await t.http().get(`${url}/meta`).set(player.auth).expect(404);
      await getRaw(url, author.auth).expect(200);
      await t.prisma.challenge.update({ where: { id: ch.id }, data: { state: 'PUBLISHED' } });
      const dl = await getRaw(url, player.auth).expect(200);
      expect((dl.body as Buffer).equals(PE)).toBe(true);
      expect(dl.headers['content-disposition']).toBe(
        `attachment; filename="crackme.exe"; filename*=UTF-8''crackme.exe`,
      );
      expect(dl.headers['x-content-type-options']).toBe('nosniff');
      expect(dl.headers['content-security-policy']).toContain('sandbox');
      await t.http().get(url).expect(404); // guests never download attachments
      const meta = await t.http().get(`${url}/meta`).set(player.auth).expect(200);
      expect(meta.body).toMatchObject({ originalName: 'crackme.exe', size: PE.length });
      const detail = await t.http().get(`/api/v1/challenges/${ch.id}`).set(player.auth).expect(200);
      expect(detail.body.files).toEqual([expect.objectContaining({ name: 'crackme.exe', url })]);
      expect((await t.http().get('/api/v1/challenges').set(player.auth)).body[0].hasFiles).toBe(
        true,
      );
    });

    it('serves text inline as utf-8 and sanitizes hostile file names', async () => {
      const ch = await seedChallenge(t, {
        state: 'DRAFT',
        authorId: author.user.id,
        categoryId: catId,
      });
      const res = await upload(
        ch.id,
        Buffer.from('print("hi")\n'),
        '../../etc/"evil"\r\nX-Injected: 1.py',
      ).expect(201);
      expect(res.body.originalName).not.toMatch(/[\\/"\r\n]/);
      const dl = await t.http().get(res.body.url).set(author.auth).expect(200);
      expect(dl.headers['content-type']).toBe('text/plain; charset=utf-8');
      expect(dl.headers['content-disposition']).toMatch(/^inline; filename="/);
      expect(dl.headers['x-injected']).toBeUndefined();
    });

    it('rejects disallowed types and enforces author ownership / editable state', async () => {
      const ch = await seedChallenge(t, {
        state: 'DRAFT',
        authorId: author.user.id,
        categoryId: catId,
      });
      await upload(ch.id, PE, 'payload.png').expect(400);
      await upload(ch.id, Buffer.from('#!/bin/sh\nrm -rf /\n'), 'x.sh').expect(400);
      const other = await actor(t, 'author2', { role: 'AUTHOR' });
      await upload(ch.id, Buffer.from('a'), 'a.txt', other).expect(404);
      const pub = await seedChallenge(t, { authorId: author.user.id, categoryId: catId });
      await upload(pub.id, Buffer.from('a'), 'a.txt').expect(403);
      const player = await actor(t, 'player');
      await upload(ch.id, Buffer.from('a'), 'a.txt', player).expect(403);
      await upload('not-a-uuid', Buffer.from('a'), 'a.txt').expect(400);
      // Refusals that happen after multer wrote the temp file (bad id, not the author, published)
      // must not leave it behind.
      const { readdirSync } = await import('node:fs');
      expect(readdirSync(join(uploads(), '.tmp'))).toEqual([]);
    });

    it('detach removes the file; DELETE /files/:id is owner/admin only', async () => {
      const ch = await seedChallenge(t, {
        state: 'DRAFT',
        authorId: author.user.id,
        categoryId: catId,
      });
      const a = (await upload(ch.id, Buffer.from('one'), 'one.txt').expect(201)).body;
      const b = (await upload(ch.id, Buffer.from('two'), 'two.txt').expect(201)).body;
      await t
        .http()
        .delete(`/api/v1/author/challenges/${ch.id}/files/${a.id}`)
        .set(author.auth)
        .expect(204);
      await t
        .http()
        .delete(`/api/v1/author/challenges/${ch.id}/files/${a.id}`)
        .set(author.auth)
        .expect(404);
      const stranger = await actor(t, 'stranger');
      await t.http().delete(`/api/v1/files/${b.id}`).set(stranger.auth).expect(404);
      const root = await actor(t, 'root', { role: 'ADMIN' });
      await t.http().delete(`/api/v1/files/${b.id}`).set(root.auth).expect(204);
      expect(await t.prisma.file.count()).toBe(0);
      expect(await t.prisma.auditLog.count({ where: { action: 'FILE_DELETE' } })).toBe(1);
    });

    it('unknown files are 404 and ids are validated', async () => {
      await t.http().get('/api/v1/files/00000000-0000-4000-8000-000000000000').expect(404);
      await t.http().get('/api/v1/files/nope').expect(400);
    });

    it('a file row whose bytes are gone answers 404', async () => {
      const ch = await seedChallenge(t, {
        state: 'DRAFT',
        authorId: author.user.id,
        categoryId: catId,
      });
      const f = (await upload(ch.id, Buffer.from('x'), 'x.txt').expect(201)).body;
      const row = await t.prisma.file.findUniqueOrThrow({ where: { id: f.id } });
      const { rmSync } = await import('node:fs');
      rmSync(join(uploads(), row.storageKey));
      await t.http().get(f.url).set(author.auth).expect(404);
    });
  });
});
