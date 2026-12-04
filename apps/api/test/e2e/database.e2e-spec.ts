import { Test, type TestingModule } from '@nestjs/testing';
import { ConfigModule } from '../../src/config/config.module';
import { HealthModule } from '../../src/health/health.module';
import { HealthService } from '../../src/health/health.service';
import { PrismaModule } from '../../src/prisma/prisma.module';
import { PrismaService } from '../../src/prisma/prisma.service';
import { serializable } from '../../src/prisma/transactions';
import { SecretsModule } from '../../src/secrets/secrets.module';
import { resetDb } from '../helpers/db';
import { e2eEnv } from '../helpers/e2e-env';

describe('Database schema & PrismaService (e2e)', () => {
  let mod: TestingModule;
  let prisma: PrismaService;

  const user = (n: string, extra: object = {}) =>
    prisma.user.create({
      data: {
        email: `${n}@x.io`,
        username: n,
        passwordHash: 'h',
        acceptedTermsAt: new Date(),
        ...extra,
      },
    });

  const category = () => prisma.category.create({ data: { slug: 'web', name: 'Web' } });

  const challenge = async (extra: object = {}) =>
    prisma.challenge.create({
      data: {
        slug: `c-${Math.random().toString(36).slice(2, 8)}`,
        title: 'T',
        description: '',
        categoryId: (await category()).id,
        difficulty: 'EASY',
        flags: { create: [{ name: 'flag', label: 'Flag', type: 'STATIC', hash: 'x' }] },
        ...extra,
      },
      include: { flags: true },
    });

  const team = (name: string) =>
    prisma.team.create({
      data: { name, slug: name.toLowerCase(), inviteCode: name.toUpperCase().padEnd(12, 'A') },
    });

  beforeAll(async () => {
    Object.assign(process.env, e2eEnv());
    mod = await Test.createTestingModule({
      imports: [ConfigModule, HealthModule, SecretsModule, PrismaModule],
    }).compile();
    await mod.init();
    prisma = mod.get(PrismaService);
  });

  beforeEach(() => resetDb(prisma));
  afterAll(() => mod.close());

  it('connects and registers a passing readiness check', async () => {
    const r = await mod.get(HealthService).readiness();
    expect(r.checks.database).toMatchObject({ status: 'ok' });
  });

  it('email and username are unique case-insensitively (citext)', async () => {
    await user('Alice');
    await expect(user('alice', { email: 'other@x.io' })).rejects.toMatchObject({ code: 'P2002' });
    await expect(
      prisma.user.create({
        data: {
          email: 'ALICE@X.IO',
          username: 'bob',
          passwordHash: 'h',
          acceptedTermsAt: new Date(),
        },
      }),
    ).rejects.toMatchObject({ code: 'P2002' });
    expect(await prisma.user.findUnique({ where: { email: 'alice@X.io' } })).not.toBeNull();
  });

  it('a user can belong to at most one team', async () => {
    const u = await user('carol');
    const [t1, t2] = [await team('One'), await team('Two')];
    await prisma.teamMember.create({ data: { teamId: t1.id, userId: u.id, role: 'CAPTAIN' } });
    await expect(
      prisma.teamMember.create({ data: { teamId: t2.id, userId: u.id } }),
    ).rejects.toMatchObject({ code: 'P2002' });
  });

  it('team names are unique case-insensitively', async () => {
    await team('Rocket');
    await expect(
      prisma.team.create({
        data: { name: 'rocket', slug: 'rocket-2', inviteCode: 'BBBBBBBBBBBB' },
      }),
    ).rejects.toMatchObject({ code: 'P2002' });
  });

  it('a team captures each flag at most once (but several flags of one challenge)', async () => {
    const [u, t, c] = [await user('dave'), await team('Solvers'), await challenge()];
    const flag = c.flags[0]!;
    const solve = (challengeFlagId: string) =>
      prisma.solve.create({
        data: { challengeId: c.id, challengeFlagId, teamId: t.id, userId: u.id },
      });
    await solve(flag.id);
    await expect(solve(flag.id)).rejects.toMatchObject({ code: 'P2002' });
    const root = await prisma.challengeFlag.create({
      data: { challengeId: c.id, name: 'root', label: 'Root', type: 'STATIC', hash: 'y' },
    });
    await expect(solve(root.id)).resolves.toMatchObject({ challengeFlagId: root.id });
    await expect(
      prisma.challengeFlag.create({
        data: { challengeId: c.id, name: 'root', label: 'Dup', type: 'STATIC', hash: 'z' },
      }),
    ).rejects.toMatchObject({ code: 'P2002' });
  });

  it('a team completes a challenge once; one active attackbox per team', async () => {
    const [u, t, c] = [await user('gina'), await team('Pwners'), await challenge()];
    const done = () =>
      prisma.challengeCompletion.create({
        data: { challengeId: c.id, teamId: t.id, userId: u.id },
      });
    await done();
    await expect(done()).rejects.toMatchObject({ code: 'P2002' });
    const box = (status: 'STARTING' | 'RUNNING' | 'STOPPED') =>
      prisma.attackbox.create({
        data: { teamId: t.id, startedById: u.id, status, expiresAt: new Date(Date.now() + 60_000) },
      });
    await box('RUNNING');
    await expect(box('STARTING')).rejects.toMatchObject({ code: 'P2002' });
    await expect(box('STOPPED')).resolves.toBeTruthy();
  });

  it('allows only one active instance per (challenge, team) — partial unique index', async () => {
    const [u, t, c] = [
      await user('erin'),
      await team('Inst'),
      await challenge({ deployKind: 'SINGLE' }),
    ];
    const base = {
      challengeId: c.id,
      teamId: t.id,
      startedById: u.id,
      expiresAt: new Date(Date.now() + 60_000),
    };
    await prisma.instance.create({ data: { ...base, status: 'STOPPED' } });
    await prisma.instance.create({ data: { ...base, status: 'FAILED' } });
    await prisma.instance.create({ data: { ...base, status: 'STARTING' } });
    await expect(prisma.instance.create({ data: { ...base, status: 'RUNNING' } })).rejects.toThrow(
      /instance_active_unique|Unique constraint/,
    );
  });

  it('enforces CHECK constraints', async () => {
    await expect(user('neg', { xp: -1 })).rejects.toThrow();
    await expect(challenge({ initialValue: 100, minimumValue: 200 })).rejects.toThrow();
    await prisma.ctfConfig.create({ data: { name: 'CTF' } });
    await expect(prisma.ctfConfig.create({ data: { id: 2, name: 'CTF2' } })).rejects.toThrow();
    await expect(
      prisma.ctfConfig.update({ where: { id: 1 }, data: { maxTeamSize: 0 } }),
    ).rejects.toThrow();
  });

  it('cascades user deletion to memberships and tokens but keeps authored challenges', async () => {
    const u = await user('frank');
    const t = await team('Casc');
    await prisma.teamMember.create({ data: { teamId: t.id, userId: u.id } });
    await prisma.refreshToken.create({
      data: { userId: u.id, tokenHash: 'x', familyId: u.id, expiresAt: new Date() },
    });
    const c = await challenge({ authorId: u.id });
    await prisma.user.delete({ where: { id: u.id } });
    expect(await prisma.teamMember.count()).toBe(0);
    expect(await prisma.refreshToken.count()).toBe(0);
    expect((await prisma.challenge.findUnique({ where: { id: c.id } }))?.authorId).toBeNull();
  });

  it('serializable() prevents lost updates under concurrency', async () => {
    const u = await user('gina');
    await Promise.all(
      Array.from({ length: 10 }, () =>
        serializable(
          prisma,
          async (tx) => {
            const cur = await tx.user.findUniqueOrThrow({ where: { id: u.id } });
            await tx.user.update({ where: { id: u.id }, data: { xp: cur.xp + 1 } });
          },
          { attempts: 25, baseDelayMs: 5 },
        ),
      ),
    );
    expect((await prisma.user.findUniqueOrThrow({ where: { id: u.id } })).xp).toBe(10);
  });
});
