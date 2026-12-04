import { ACHIEVEMENTS, InviteCode } from '@flaghub/shared';
import { NestFactory } from '@nestjs/core';
import { PasswordService } from '../../src/auth/password.service';
import { APP_CONFIG } from '../../src/config/config.module';
import type { AppConfig } from '../../src/config/config.schema';
import { APP_SECRETS, type AppSecrets } from '../../src/secrets/secrets.types';
import { DEFAULT_CATEGORIES, DEMO_PASSWORD, DEMO_TEAMS } from '../../src/seed/seed.data';
import { SeedModule } from '../../src/seed/seed.module';
import { SeedService } from '../../src/seed/seed.service';
import { createTestApp, type TestApp } from '../helpers/app';
import { e2eEnv } from '../helpers/e2e-env';
import { seedUser } from '../helpers/users';

describe('Seed (e2e)', () => {
  let t: TestApp;
  let config: AppConfig;
  let secrets: AppSecrets;
  const passwords = new PasswordService();
  const seeder = (overrides: Partial<AppConfig> = {}, sec: Partial<AppSecrets['bootstrap']> = {}) =>
    new SeedService(
      t.prisma,
      passwords,
      { ...config, ...overrides },
      {
        ...secrets,
        bootstrap: { ...secrets.bootstrap, ...sec },
      },
    );
  const totalAchievements = ACHIEVEMENTS.length + DEFAULT_CATEGORIES.length;

  beforeAll(async () => {
    t = await createTestApp();
    config = t.app.get(APP_CONFIG);
    secrets = t.app.get(APP_SECRETS);
  });
  beforeEach(() => t.reset());
  afterAll(() => t.close());

  it('creates reference data, CtfConfig and the bootstrap admin on an empty DB', async () => {
    const report = await seeder().run();
    expect(report).toEqual({
      categories: 6,
      achievements: totalAchievements,
      ctfConfigCreated: true,
      admin: 'created',
      demo: 'disabled',
    });
    expect(await t.prisma.category.count()).toBe(6);
    expect(await t.prisma.achievement.count()).toBe(totalAchievements);
    expect(
      await t.prisma.achievement.findUnique({ where: { code: 'CATEGORY_MASTER_WEB' } }),
    ).not.toBeNull();
    expect(await t.prisma.ctfConfig.findUniqueOrThrow({ where: { id: 1 } })).toMatchObject({
      name: config.CTF_NAME,
      registrationOpen: true,
    });
    const admin = await t.prisma.user.findFirstOrThrow({ where: { role: 'ADMIN' } });
    expect(admin.username).toBe(secrets.bootstrap.adminUsername);
    expect(await passwords.verify(admin.passwordHash, secrets.bootstrap.adminPassword)).toBe(true);
  });

  it('is idempotent: a second run changes nothing and never resets the admin', async () => {
    await seeder({ SEED_DEMO_DATA: true }).run();
    const admin = await t.prisma.user.findFirstOrThrow({ where: { role: 'ADMIN' } });
    await t.prisma.user.update({
      where: { id: admin.id },
      data: { passwordHash: 'changed-by-admin' },
    });
    await t.prisma.ctfConfig.update({
      where: { id: 1 },
      data: { name: 'Renamed', registrationOpen: false },
    });
    const counts = async () => ({
      users: await t.prisma.user.count(),
      teams: await t.prisma.team.count(),
      members: await t.prisma.teamMember.count(),
      categories: await t.prisma.category.count(),
      achievements: await t.prisma.achievement.count(),
    });
    const before = await counts();

    const report = await seeder({ SEED_DEMO_DATA: true }).run();
    expect(report).toMatchObject({
      ctfConfigCreated: false,
      admin: 'exists',
      demo: 'skipped-not-empty',
    });
    expect(await counts()).toEqual(before);
    expect((await t.prisma.user.findUniqueOrThrow({ where: { id: admin.id } })).passwordHash).toBe(
      'changed-by-admin',
    );
    expect(await t.prisma.ctfConfig.findUniqueOrThrow({ where: { id: 1 } })).toMatchObject({
      name: 'Renamed',
      registrationOpen: false,
    });
  });

  it('keeps admin edits to categories but refreshes achievement definitions', async () => {
    await seeder().run();
    await t.prisma.category.update({ where: { slug: 'web' }, data: { color: '#000000' } });
    await t.prisma.achievement.update({
      where: { code: 'FIRST_BLOOD' },
      data: { xpReward: 1, name: 'old' },
    });
    await seeder().run();
    expect((await t.prisma.category.findUniqueOrThrow({ where: { slug: 'web' } })).color).toBe(
      '#000000',
    );
    expect(
      await t.prisma.achievement.findUniqueOrThrow({ where: { code: 'FIRST_BLOOD' } }),
    ).toMatchObject({ xpReward: 100, name: 'First Blood' });
  });

  it('adds a CATEGORY_MASTER achievement for admin-created categories', async () => {
    await seeder().run();
    await t.prisma.category.create({ data: { slug: 'osint', name: 'OSINT' } });
    const report = await seeder().run();
    expect(report.achievements).toBe(totalAchievements + 1);
    expect(
      await t.prisma.achievement.findUnique({ where: { code: 'CATEGORY_MASTER_OSINT' } }),
    ).not.toBeNull();
  });

  it('does not take over an existing account that uses the bootstrap username', async () => {
    const squatter = await seedUser(t, secrets.bootstrap.adminUsername);
    expect((await seeder().run()).admin).toBe('skipped-conflict');
    expect(await t.prisma.user.count({ where: { role: 'ADMIN' } })).toBe(0);
    expect((await t.prisma.user.findUniqueOrThrow({ where: { id: squatter.id } })).role).toBe(
      'PLAYER',
    );
  });

  it('demo: 1 author and 8 players in 3 teams with one captain each, loginable with the demo password', async () => {
    expect((await seeder({ SEED_DEMO_DATA: true }).run()).demo).toBe('created');
    expect(await t.prisma.user.count({ where: { role: 'AUTHOR' } })).toBe(1);
    expect(await t.prisma.user.count({ where: { role: 'PLAYER' } })).toBe(8);
    expect(await t.prisma.team.count()).toBe(3);
    for (const team of DEMO_TEAMS) {
      const members = await t.prisma.teamMember.findMany({
        where: { team: { slug: team.slug } },
        include: { user: true },
      });
      expect(members.map((m) => m.user.username).sort()).toEqual([...team.members].sort());
      expect(members.filter((m) => m.role === 'CAPTAIN')).toHaveLength(1);
    }
    const codes = (await t.prisma.team.findMany()).map((x) => x.inviteCode);
    expect(new Set(codes).size).toBe(3);
    for (const c of codes) expect(InviteCode.safeParse(c).success).toBe(true);
    const res = await t
      .http()
      .post('/api/v1/auth/login')
      .send({ login: 'neo', password: DEMO_PASSWORD })
      .expect(200);
    expect(res.body.user.username).toBe('neo');
  });

  it('demo is skipped when real users already exist', async () => {
    await seedUser(t, 'realplayer');
    expect((await seeder({ SEED_DEMO_DATA: true }).run()).demo).toBe('skipped-not-empty');
    expect(await t.prisma.team.count()).toBe(0);
  });

  it('the seed module boots standalone (entrypoint wiring)', async () => {
    Object.assign(process.env, e2eEnv());
    const ctx = await NestFactory.createApplicationContext(SeedModule, { logger: false });
    try {
      const report = await ctx.get(SeedService).run();
      expect(report.admin).toBe('created');
    } finally {
      await ctx.close();
    }
  });
});
