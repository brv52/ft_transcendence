import { readDeploy } from '@flaghub/shared';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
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

/** schema-2 challenges with several named DYNAMIC flags and machine/lab deployments. */
const MULTIFLAG: Record<
  string,
  { deployKind: 'SINGLE' | 'LAB'; hosts: number; networks: number; flags: [string, string][] }
> = {
  'machine-lighthouse': {
    deployKind: 'SINGLE',
    hosts: 1,
    networks: 1,
    flags: [
      ['user', 'FLAG_USER'],
      ['root', 'FLAG_ROOT'],
    ],
  },
  'lab-corp-breach': {
    deployKind: 'LAB',
    hosts: 3,
    networks: 2,
    flags: [
      ['web', 'FLAG_WEB'],
      ['db', 'FLAG_DB'],
      ['root', 'FLAG_ROOT'],
    ],
  },
};
const ALL_SLUGS = [...Object.keys(STATIC_FLAGS), ...DYNAMIC_SLUGS, ...Object.keys(MULTIFLAG)];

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

  it('imports all seed challenges: flags hashed, files attached, images set, SOLUTION.md excluded', async () => {
    const admin = await actor(t, 'admin', { role: 'ADMIN' });
    const report = await importer.importAll(CHALLENGES_DIR, {
      mode: 'sync',
      actorId: admin.user.id,
    });

    expect(report.errors).toEqual([]);
    expect(report.created.sort()).toEqual([...ALL_SLUGS].sort());
    expect(report.updated).toEqual([]);
    expect(await t.prisma.challenge.count()).toBe(ALL_SLUGS.length);

    // STATIC flags are stored only as an HMAC of the real value; the plaintext never lands in a column.
    for (const [slug, value] of Object.entries(STATIC_FLAGS)) {
      const c = await t.prisma.challenge.findUniqueOrThrow({
        where: { slug },
        include: { flags: true },
      });
      expect(c.flags).toHaveLength(1);
      expect(c.flags[0]).toMatchObject({ name: 'flag', type: 'STATIC', regex: null, envVar: null });
      expect(c.flags[0]!.hash).toBe(flags.hashStatic(value));
      expect(c.state).toBe('PUBLISHED');
      expect(c.publishedAt).not.toBeNull();
      expect(c.authorId).toBe(admin.user.id); // manifest "author: admin" resolves to the user
    }

    // DYNAMIC challenges carry no stored flag but do get an instance image and port.
    for (const slug of DYNAMIC_SLUGS) {
      const c = await t.prisma.challenge.findUniqueOrThrow({
        where: { slug },
        include: { flags: true },
      });
      expect(c.flags).toEqual([
        expect.objectContaining({ name: 'flag', type: 'DYNAMIC', hash: null, envVar: 'FLAG' }),
      ]);
      expect(c.deployKind).toBe('SINGLE');
      const d = readDeploy(c.deploySpec);
      expect(d.hosts).toHaveLength(1);
      expect(d.hosts[0]).toMatchObject({ name: 'main', image: `flaghub/chal-${slug}:latest` });
      expect(d.hosts[0]!.expose[0]!.port).toBeGreaterThan(0);
    }

    // schema-2 multi-flag challenges: every named DYNAMIC flag imported (hash null, envVar set),
    // the deploy kind, host count and network count preserved.
    for (const [slug, spec] of Object.entries(MULTIFLAG)) {
      const c = await t.prisma.challenge.findUniqueOrThrow({
        where: { slug },
        include: { flags: { orderBy: { order: 'asc' } } },
      });
      expect(c.deployKind).toBe(spec.deployKind);
      expect(c.security).toBe('MACHINE');
      expect(c.attackboxEnabled).toBe(true);
      expect(c.flags.map((f) => [f.name, f.envVar])).toEqual(spec.flags);
      for (const f of c.flags) {
        expect(f).toMatchObject({ type: 'DYNAMIC', hash: null });
      }
      const d = readDeploy(c.deploySpec);
      expect(d.hosts).toHaveLength(spec.hosts);
      expect(d.networks).toHaveLength(spec.networks);
    }
    // machine-lighthouse exposes two ports (HTTP + SSH); the lab has exactly one entry host.
    const lh = readDeploy(
      (await t.prisma.challenge.findUniqueOrThrow({ where: { slug: 'machine-lighthouse' } }))
        .deploySpec,
    );
    expect(lh.hosts[0]!.expose.map((e) => e.protocol).sort()).toEqual(['http', 'ssh']);
    const lab = readDeploy(
      (await t.prisma.challenge.findUniqueOrThrow({ where: { slug: 'lab-corp-breach' } }))
        .deploySpec,
    );
    expect(lab.hosts.filter((h) => h.entry)).toHaveLength(1);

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
    expect(await t.prisma.challenge.count()).toBe(ALL_SLUGS.length);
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

  describe('challenge.yml schema 2', () => {
    let dir: string;
    beforeEach(() => {
      dir = mkdtempSync(join(tmpdir(), 'fh-import-'));
    });
    afterEach(() => rmSync(dir, { recursive: true, force: true }));

    const write = (slug: string, yml: string, extra: Record<string, string> = {}) => {
      mkdirSync(join(dir, slug), { recursive: true });
      writeFileSync(join(dir, slug, 'challenge.yml'), yml);
      for (const [name, content] of Object.entries(extra))
        writeFileSync(join(dir, slug, name), content);
    };
    const machine = (flags: string) => `schema: 2
slug: machine-test
title: Machine Test
category: misc
difficulty: MEDIUM
description: Pwn it.
state: PUBLISHED
flags:
${flags}
deploy:
  kind: single
  security: machine
  hosts:
    - name: box
      image: flaghub/chal-machine-test
      expose:
        - { port: 80, protocol: http }
        - { port: 22, protocol: ssh, user: keeper }
checker: solve.py
`;
    const userRoot = `  - { name: user, type: DYNAMIC, env: FLAG_USER, scoring: { type: DYNAMIC, initial: 200, minimum: 50, decay: 10 } }
  - { name: root, label: Root shell, type: DYNAMIC, env: FLAG_ROOT }
`;

    it('imports flags and the deployment; a re-sync keeps flags (and their solves) by name', async () => {
      write('machine-test', machine(userRoot), { 'solve.py': 'print(1)' });
      const first = await importer.importAll(dir, { mode: 'sync' });
      expect(first).toMatchObject({ created: ['machine-test'], errors: [] });
      const c = await t.prisma.challenge.findUniqueOrThrow({
        where: { slug: 'machine-test' },
        include: { flags: { orderBy: { order: 'asc' } } },
      });
      expect(c).toMatchObject({
        deployKind: 'SINGLE',
        security: 'MACHINE',
        attackboxEnabled: false,
      });
      expect(c.flags.map((f) => [f.name, f.label, f.envVar, f.initialValue, f.decay])).toEqual([
        ['user', 'User', 'FLAG_USER', 200, 10],
        ['root', 'Root shell', 'FLAG_ROOT', 500, 20],
      ]);
      expect(readDeploy(c.deploySpec).hosts[0]!.expose[1]).toEqual({
        port: 22,
        protocol: 'ssh',
        label: 'SSH',
        user: 'keeper',
      });

      // Solve "user", then re-sync with a relabelled user flag and a new bonus flag.
      const team = await t.prisma.team.create({
        data: { name: 'T', slug: 't', inviteCode: 'TTTTTTTTTTTT' },
      });
      const u = await actor(t, 'solver');
      const userFlag = c.flags[0]!;
      await t.prisma.solve.create({
        data: {
          challengeId: c.id,
          challengeFlagId: userFlag.id,
          teamId: team.id,
          userId: u.user.id,
        },
      });
      write(
        'machine-test',
        machine(`  - { name: user, label: User shell, type: DYNAMIC, env: FLAG_USER }
  - { name: root, type: DYNAMIC, env: FLAG_ROOT }
  - { name: bonus, type: STATIC, value: 'FLAG{b0nus}' }
`),
        { 'solve.py': 'print(1)' },
      );
      expect(await importer.importAll(dir, { mode: 'sync' })).toMatchObject({
        updated: ['machine-test'],
        errors: [],
      });
      const after = await t.prisma.challengeFlag.findMany({
        where: { challengeId: c.id },
        orderBy: { order: 'asc' },
      });
      expect(after.map((f) => f.name)).toEqual(['user', 'root', 'bonus']);
      expect(after[0]).toMatchObject({ id: userFlag.id, label: 'User shell' });
      expect(after[2]!.hash).toBe(flags.hashStatic('FLAG{b0nus}'));
      expect(await t.prisma.solve.count({ where: { challengeFlagId: userFlag.id } })).toBe(1);

      // Removing a flag that has solves is refused; the challenge stays as it was.
      write('machine-test', machine('  - { name: root, type: DYNAMIC, env: FLAG_ROOT }\n'), {
        'solve.py': 'x',
      });
      const refused = await importer.importAll(dir, { mode: 'sync' });
      expect(refused.errors).toEqual([
        { slug: 'machine-test', message: 'flags: "user" has solves and cannot be removed' },
      ]);
      expect(await t.prisma.challengeFlag.count({ where: { challengeId: c.id } })).toBe(3);
    });

    it('reports v2 manifest errors with their path', async () => {
      write('machine-test', machine(userRoot)); // no solve.py
      write(
        'lab-bad',
        `schema: 2
slug: lab-bad
title: Lab Bad
category: misc
difficulty: HARD
description: x
flags: [{ name: a, type: DYNAMIC, env: FLAG_A }]
deploy:
  kind: lab
  networks: [{ name: dmz }]
  hosts:
    - { name: web, image: flaghub/chal-lab-bad-web, networks: [dmz] }
    - { name: db, image: flaghub/chal-lab-bad-db, networks: [dmz] }
`,
      );
      write(
        'regex-bad',
        `schema: 2
slug: regex-bad
title: Regex Bad
category: misc
difficulty: EASY
description: x
flags: [{ name: a, type: REGEX, regex: '(a)\\1' }]
`,
      );
      const report = await importer.importAll(dir, { mode: 'sync' });
      expect(report.created).toEqual([]);
      expect(report.errors).toEqual([
        { slug: 'lab-bad', message: 'deploy.hosts: A lab has exactly one entry host' },
        { slug: 'machine-test', message: 'checker: solve.py not found in the challenge directory' },
        {
          slug: 'regex-bad',
          message: 'flags.a.regex: unsupported by RE2 (no backreferences or lookaround)',
        },
      ]);
    });
  });
});
