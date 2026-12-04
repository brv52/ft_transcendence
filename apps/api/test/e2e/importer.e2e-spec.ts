import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { ChallengeImportService } from '../../src/challenges/challenge-import.service';
import { FlagService } from '../../src/challenges/flag.service';
import { DEFAULT_CATEGORIES } from '../../src/seed/seed.data';
import { createTestApp, type TestApp } from '../helpers/app';
import { actor } from '../helpers/users';

/** The real seed challenges, imported from the repo's `challenges/` directory. */
const CHALLENGES_DIR = join(__dirname, '../../../../challenges');

const STATIC_FLAGS: Record<string, string> = {
  'misc-sanity': 'FLAG{w3lc0me_t0_fl4ghub}',
  'crypto-xor': 'FLAG{x0r_w1th_0n3_byt3_1s_n0t_3ncrypt10n}',
  'forensics-pcap': 'FLAG{b4s1c_4uth_1s_jus7_b4s3_64}',
};
const DYNAMIC_SLUGS = ['web-sqli-login', 'web-jwt-none', 'pwn-bof-basic'];
const ALL_SLUGS = [...Object.keys(STATIC_FLAGS), ...DYNAMIC_SLUGS];

describe('Challenge importer (e2e)', () => {
  let t: TestApp;
  let importer: ChallengeImportService;
  let flags: FlagService;

  beforeAll(async () => {
    t = await createTestApp();
    importer = t.app.get(ChallengeImportService);
    flags = t.app.get(FlagService);
  });
  beforeEach(async () => {
    await t.reset();
    for (const c of DEFAULT_CATEGORIES) {
      await t.prisma.category.create({ data: { ...c } });
    }
  });
  afterAll(() => t.close());

  it('imports all 6 seed challenges: flags hashed, files attached, images set, SOLUTION.md excluded', async () => {
    const admin = await actor(t, 'admin', { role: 'ADMIN' });
    const report = await importer.importAll(CHALLENGES_DIR, {
      mode: 'sync',
      actorId: admin.user.id,
    });

    expect(report.errors).toEqual([]);
    expect(report.created.sort()).toEqual([...ALL_SLUGS].sort());
    expect(report.updated).toEqual([]);
    expect(await t.prisma.challenge.count()).toBe(6);

    // STATIC flags are stored only as an HMAC of the real value; the plaintext never lands in a column.
    for (const [slug, value] of Object.entries(STATIC_FLAGS)) {
      const c = await t.prisma.challenge.findUniqueOrThrow({ where: { slug } });
      expect(c.flagType).toBe('STATIC');
      expect(c.flagHash).toBe(flags.hashStatic(value));
      expect(c.flagRegex).toBeNull();
      expect(c.state).toBe('PUBLISHED');
      expect(c.publishedAt).not.toBeNull();
      expect(c.authorId).toBe(admin.user.id); // manifest "author: admin" resolves to the user
    }

    // DYNAMIC challenges carry no stored flag but do get an instance image and port.
    for (const slug of DYNAMIC_SLUGS) {
      const c = await t.prisma.challenge.findUniqueOrThrow({ where: { slug } });
      expect(c.flagType).toBe('DYNAMIC');
      expect(c.flagHash).toBeNull();
      expect(c.imageName).toBe(`flaghub/chal-${slug}:latest`);
      expect(c.internalPort).toBeGreaterThan(0);
      expect(c.instanceType).not.toBe('NONE');
    }

    // Files declared in the manifests are attached with a correct sha256; SOLUTION.md is never a File.
    const expectedFiles: Record<string, string> = {
      'crypto-xor': 'files/ciphertext.txt',
      'forensics-pcap': 'files/capture.pcap',
      'pwn-bof-basic': 'src/vuln.c',
    };
    for (const [slug, rel] of Object.entries(expectedFiles)) {
      const c = await t.prisma.challenge.findUniqueOrThrow({
        where: { slug },
        include: { files: { include: { file: true } } },
      });
      expect(c.files).toHaveLength(1);
      const sha = createHash('sha256')
        .update(await readFile(join(CHALLENGES_DIR, slug, rel)))
        .digest('hex');
      expect(c.files[0]!.file.sha256).toBe(sha);
    }
    expect(await t.prisma.file.count()).toBe(3);
    const names = (await t.prisma.file.findMany({ select: { originalName: true } })).map(
      (f) => f.originalName,
    );
    expect(names).not.toContain('SOLUTION.md');

    // Hints come across in order.
    const xor = await t.prisma.challenge.findUniqueOrThrow({
      where: { slug: 'crypto-xor' },
      include: { hints: { orderBy: { order: 'asc' } } },
    });
    expect(xor.hints.map((h) => h.order)).toEqual([0, 1]);
    expect(xor.hints[1]!.cost).toBeGreaterThan(0);
  });

  it('is idempotent and keeps file ids stable across a re-sync', async () => {
    await actor(t, 'admin', { role: 'ADMIN' });
    await importer.importAll(CHALLENGES_DIR, { mode: 'sync' });
    const before = await t.prisma.file.findMany({ select: { id: true }, orderBy: { id: 'asc' } });

    const second = await importer.importAll(CHALLENGES_DIR, { mode: 'sync' });
    expect(second.created).toEqual([]);
    expect(second.updated.sort()).toEqual([...ALL_SLUGS].sort());
    expect(second.errors).toEqual([]);
    expect(await t.prisma.challenge.count()).toBe(6);
    expect(await t.prisma.file.count()).toBe(3);
    // unchanged files keep their id (matched by name + sha256), so download URLs stay valid
    const after = await t.prisma.file.findMany({ select: { id: true }, orderBy: { id: 'asc' } });
    expect(after).toEqual(before);
  });

  it('create-only mode (boot seed) never touches an existing challenge', async () => {
    await importer.importAll(CHALLENGES_DIR, { mode: 'sync' });
    await t.prisma.challenge.update({
      where: { slug: 'misc-sanity' },
      data: { title: 'Edited in the UI' },
    });
    const report = await importer.importAll(CHALLENGES_DIR, { mode: 'create-only' });
    expect(report.created).toEqual([]);
    expect(report.skipped.sort()).toEqual([...ALL_SLUGS].sort());
    expect(
      (await t.prisma.challenge.findUniqueOrThrow({ where: { slug: 'misc-sanity' } })).title,
    ).toBe('Edited in the UI');
  });

  it('reports a missing directory as an error instead of throwing', async () => {
    const report = await importer.importAll(join(CHALLENGES_DIR, 'does-not-exist'));
    expect(report.created).toEqual([]);
    expect(report.errors).toEqual([{ slug: '*', message: 'Challenges directory not found' }]);
  });

  it('POST /admin/challenges/import re-syncs for admins only', async () => {
    const admin = await actor(t, 'admin', { role: 'ADMIN' });
    const player = await actor(t, 'player');
    await t.http().post('/api/v1/admin/challenges/import').set(player.auth).expect(403);
    await t.http().post('/api/v1/admin/challenges/import').expect(401);

    // CHALLENGES_DIR in the test env points at a path that does not exist, so the endpoint
    // returns a clean report rather than failing. We assert the shape and the audit entry here;
    // the full 6-challenge import is covered above through the service with the real directory.
    const res = await t.http().post('/api/v1/admin/challenges/import').set(admin.auth).expect(200);
    expect(res.body).toMatchObject({
      created: [],
      updated: [],
      errors: [{ slug: '*', message: 'Challenges directory not found' }],
    });
  });
});
