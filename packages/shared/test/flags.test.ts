import { describe, expect, it } from 'vitest';
import {
  ChallengeFlagCreateDto,
  ChallengeFlagPatchDto,
  ChallengeManifestV2,
  defaultEnvVar,
  defaultFlagLabel,
  flagSetIssues,
  parseChallengeManifest,
  toFlagSpec,
} from '../src';

const paths = (r: { error?: { issues: { path: (string | number)[] }[] } }) =>
  (r.error?.issues ?? []).map((i) => i.path.join('.'));

describe('ChallengeFlagCreateDto', () => {
  it('applies scoring defaults', () => {
    expect(
      ChallengeFlagCreateDto.parse({ name: 'root', type: 'DYNAMIC', envVar: 'FLAG_ROOT' }),
    ).toMatchObject({ scoringType: 'DYNAMIC', initialValue: 500, minimumValue: 100, decay: 20 });
  });

  it('enforces the value field that matches the type', () => {
    expect(paths(ChallengeFlagCreateDto.safeParse({ name: 'a', type: 'STATIC' }))).toContain(
      'value',
    );
    expect(
      paths(ChallengeFlagCreateDto.safeParse({ name: 'a', type: 'REGEX', regex: '(' })),
    ).toContain('regex');
    expect(paths(ChallengeFlagCreateDto.safeParse({ name: 'a', type: 'DYNAMIC' }))).toContain(
      'envVar',
    );
    expect(
      paths(
        ChallengeFlagCreateDto.safeParse({
          name: 'a',
          type: 'DYNAMIC',
          envVar: 'FLAG',
          value: 'x',
        }),
      ),
    ).toContain('value');
    expect(
      paths(
        ChallengeFlagCreateDto.safeParse({ name: 'a', type: 'STATIC', value: 'x', regex: 'y' }),
      ),
    ).toContain('regex');
    expect(
      paths(
        ChallengeFlagCreateDto.safeParse({ name: 'a', type: 'STATIC', value: 'x', envVar: 'FLAG' }),
      ),
    ).toContain('envVar');
  });

  it('validates names, env vars and scoring bounds', () => {
    for (const name of ['User', '1st', 'a-b', '', 'x'.repeat(33)])
      expect(ChallengeFlagCreateDto.safeParse({ name, type: 'STATIC', value: 'x' }).success).toBe(
        false,
      );
    for (const envVar of ['FLAGS', 'flag_user', 'FLAG_', 'PATH', 'FLAG USER'])
      expect(ChallengeFlagCreateDto.safeParse({ name: 'u', type: 'DYNAMIC', envVar }).success).toBe(
        false,
      );
    expect(
      paths(
        ChallengeFlagCreateDto.safeParse({
          name: 'u',
          type: 'STATIC',
          value: 'x',
          initialValue: 100,
          minimumValue: 200,
        }),
      ),
    ).toContain('minimumValue');
    // STATIC scoring ignores the minimum.
    expect(
      ChallengeFlagCreateDto.safeParse({
        name: 'u',
        type: 'STATIC',
        value: 'x',
        scoringType: 'STATIC',
        initialValue: 100,
        minimumValue: 200,
      }).success,
    ).toBe(true);
    expect(
      ChallengeFlagCreateDto.safeParse({ name: 'u', type: 'STATIC', value: 'x', extra: 1 }).success,
    ).toBe(false);
  });

  it('PATCH does not require the write-only value and rejects unknown keys', () => {
    expect(ChallengeFlagPatchDto.parse({ label: 'Root' })).toEqual({ label: 'Root' });
    expect(ChallengeFlagPatchDto.safeParse({ type: 'STATIC' }).success).toBe(true);
    expect(ChallengeFlagPatchDto.safeParse({ type: 'REGEX', regex: '(' }).success).toBe(false);
    expect(ChallengeFlagPatchDto.safeParse({ hash: 'x' }).success).toBe(false);
  });
});

describe('flag helpers', () => {
  it('derives labels and env vars', () => {
    expect(defaultFlagLabel('user')).toBe('User');
    expect(defaultFlagLabel('admin_root')).toBe('Admin root');
    expect(defaultEnvVar('flag')).toBe('FLAG');
    expect(defaultEnvVar('root')).toBe('FLAG_ROOT');
  });

  it('toFlagSpec fills defaults and pins STATIC scoring', () => {
    expect(toFlagSpec({ name: 'root', type: 'DYNAMIC' }, 2)).toMatchObject({
      label: 'Root',
      order: 2,
      envVar: 'FLAG_ROOT',
    });
    expect(
      toFlagSpec(
        { name: 'flag', type: 'STATIC', value: 'v', scoringType: 'STATIC', initialValue: 50 },
        0,
      ),
    ).toMatchObject({ minimumValue: 50, value: 'v' });
  });

  it('flagSetIssues: count, duplicates and deployment for dynamic flags', () => {
    expect(flagSetIssues([], true)).toHaveLength(1);
    expect(
      flagSetIssues(Array(6).fill({ name: 'a', type: 'STATIC' }), true).length,
    ).toBeGreaterThan(0);
    expect(
      flagSetIssues(
        [
          { name: 'a', type: 'DYNAMIC', envVar: 'FLAG_A' },
          { name: 'a', type: 'DYNAMIC', envVar: 'FLAG_A' },
        ],
        true,
      ).map((i) => i.message),
    ).toEqual(['Duplicate flag name', 'Duplicate environment variable']);
    expect(flagSetIssues([{ name: 'a', type: 'DYNAMIC', envVar: 'FLAG' }], false)).toEqual([
      { path: [0, 'type'], message: 'DYNAMIC flags need a deployment' },
    ]);
  });
});

const v2 = {
  schema: 2,
  slug: 'machine-lighthouse',
  title: 'Lighthouse',
  category: 'machine',
  difficulty: 'EASY',
  description: 'Pwn it.',
  flags: [
    { name: 'user', label: 'User own', type: 'DYNAMIC', env: 'FLAG_USER' },
    {
      name: 'root',
      type: 'DYNAMIC',
      env: 'FLAG_ROOT',
      scoring: { type: 'DYNAMIC', initial: 400, minimum: 100, decay: 20 },
    },
  ],
  deploy: {
    kind: 'single',
    security: 'machine',
    hosts: [
      {
        name: 'lighthouse',
        image: 'flaghub/chal-machine-lighthouse',
        expose: [{ port: 80, protocol: 'http' }],
      },
    ],
  },
  checker: 'solve.py',
};

describe('challenge.yml schema 2', () => {
  it('normalizes flags and the deployment', () => {
    const r = parseChallengeManifest(v2);
    expect(r.success).toBe(true);
    if (!r.success) return;
    expect(r.data.schema).toBe(2);
    expect(r.data.flags.map((f) => [f.name, f.label, f.envVar, f.initialValue])).toEqual([
      ['user', 'User own', 'FLAG_USER', 500],
      ['root', 'Root', 'FLAG_ROOT', 400],
    ]);
    expect(r.data.deploy.hosts[0]!.image).toBe('flaghub/chal-machine-lighthouse:latest');
    expect(r.data).toMatchObject({ checker: 'solve.py', state: 'DRAFT', flagPrefix: 'FLAG' });
  });

  it('reports flag and deploy problems with their paths', () => {
    const p = (v: unknown) => paths(ChallengeManifestV2.safeParse(v));
    expect(p({ ...v2, flags: [] })).toContain('flags');
    expect(p({ ...v2, flags: [v2.flags[0], v2.flags[0]] })).toEqual(
      expect.arrayContaining(['flags.1.name', 'flags.1.envVar']),
    );
    expect(p({ ...v2, deploy: { kind: 'none' } })).toContain('flags.0.type');
    expect(p({ ...v2, flags: [{ name: 'x', type: 'DYNAMIC' }] })).toContain('flags.0.env');
    expect(p({ ...v2, flags: [{ name: 'x', type: 'STATIC' }] })).toContain('flags.0.value');
    expect(p({ ...v2, deploy: { ...v2.deploy, hosts: [] } })).toContain('deploy.hosts');
    expect(p({ ...v2, checker: '../solve.py' })).toContain('checker');
    expect(p({ ...v2, instance: { type: 'HTTP' } })).toEqual(['']);
  });

  it('keeps accepting schema 1 manifests (one flag named flag, host main)', () => {
    const r = parseChallengeManifest({
      slug: 'web-sqli-login',
      title: 'Login Bypass',
      category: 'web',
      difficulty: 'EASY',
      description: 'x',
      scoring: { type: 'DYNAMIC', initial: 500, minimum: 100, decay: 20 },
      flag: { type: 'DYNAMIC', prefix: 'CTF' },
      instance: { type: 'HTTP', port: 5000, ttl: 1800, readonlyRootfs: true },
    });
    expect(r.success).toBe(true);
    if (!r.success) return;
    expect(r.data.flags).toEqual([
      expect.objectContaining({ name: 'flag', label: 'Flag', envVar: 'FLAG', type: 'DYNAMIC' }),
    ]);
    expect(r.data.flagPrefix).toBe('CTF');
    expect(r.data.deploy.hosts[0]).toMatchObject({
      name: 'main',
      image: 'flaghub/chal-web-sqli-login:latest',
      readonlyRootfs: true,
      expose: [{ port: 5000, protocol: 'http' }],
    });
    expect(r.data.deploy.ttl).toBe(1800);
    const bad = parseChallengeManifest({ slug: 'x' });
    expect(bad.success).toBe(false);
    expect(parseChallengeManifest(null).success).toBe(false);
  });

  it('v1 STATIC scoring pins the minimum to the initial value', () => {
    const r = parseChallengeManifest({
      slug: 'misc-sanity',
      title: 'Sanity Check',
      category: 'misc',
      difficulty: 'EASY',
      description: 'x',
      scoring: { type: 'STATIC', initial: 50 },
      flag: { type: 'STATIC', value: 'FLAG{x}' },
    });
    expect(r.success && r.data.flags[0]).toMatchObject({
      initialValue: 50,
      minimumValue: 50,
      value: 'FLAG{x}',
    });
    expect(r.success && r.data.deploy.kind).toBe('none');
  });
});
