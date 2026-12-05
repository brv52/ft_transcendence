import { describe, expect, it } from 'vitest';
import {
  ChallengeManifest,
  challengeImageName,
  hostImageName,
  ManifestFilePath,
  parseChallengeManifest,
} from '../src';

const base = {
  slug: 'web-sqli-login',
  title: 'Login Bypass',
  category: 'web',
  difficulty: 'EASY',
  description: 'Get in.',
  scoring: { type: 'DYNAMIC', initial: 500, minimum: 100, decay: 20 },
  flag: { type: 'DYNAMIC' },
  instance: { type: 'HTTP', port: 5000, ttl: 1800 },
};

describe('ChallengeManifest', () => {
  it('parses the §16.1 example and applies defaults', () => {
    const m = ChallengeManifest.parse(base);
    expect(m).toMatchObject({
      files: [],
      hints: [],
      state: 'DRAFT',
      instance: { readonlyRootfs: false },
    });
    const none = ChallengeManifest.parse({
      ...base,
      flag: { type: 'STATIC', value: 'FLAG{x}' },
      instance: undefined,
    });
    expect(none.instance).toEqual({ type: 'NONE', readonlyRootfs: false });
    expect(ChallengeManifest.parse({ ...base, hints: [{ content: 'h' }] }).hints).toEqual([
      { content: 'h', cost: 0 },
    ]);
  });

  it('rejects unknown keys (typos) at every level', () => {
    expect(ChallengeManifest.safeParse({ ...base, titel: 'x' }).success).toBe(false);
    expect(
      ChallengeManifest.safeParse({ ...base, scoring: { ...base.scoring, inital: 1 } }).success,
    ).toBe(false);
    expect(
      ChallengeManifest.safeParse({ ...base, flag: { type: 'DYNAMIC', value: 'x' } }).success,
    ).toBe(false);
    expect(
      ChallengeManifest.safeParse({ ...base, hints: [{ content: 'h', price: 1 }] }).success,
    ).toBe(false);
  });

  it('enforces flag-type requirements and cross-field rules', () => {
    const issues = (v: unknown) =>
      (ChallengeManifest.safeParse(v).error?.issues ?? []).map((i) => i.path.join('.'));
    expect(issues({ ...base, flag: { type: 'STATIC' } })).toContain('flag.value');
    expect(issues({ ...base, flag: { type: 'REGEX', regex: '(' } })).toContain('flag.regex');
    expect(issues({ ...base, instance: { type: 'NONE' } })).toContain('flag.type');
    expect(issues({ ...base, instance: { type: 'TCP' } })).toContain('instance.port');
    expect(issues({ ...base, scoring: { initial: 100, minimum: 200 } })).toContain(
      'scoring.minimum',
    );
    expect(issues({ ...base, files: ['a.txt', 'a.txt'] })).toContain('files');
    expect(issues({ ...base, instance: { type: 'HTTP', port: 80, ttl: 5 } })).toContain(
      'instance.ttl',
    );
    expect(issues({ ...base, state: 'DELETED' })).toContain('state');
  });

  it('file paths stay inside the challenge directory and never include SOLUTION.md', () => {
    for (const ok of ['files/capture.pcap', 'a.txt', 'dist/vuln.c'])
      expect(ManifestFilePath.safeParse(ok).success).toBe(true);
    for (const bad of [
      '/etc/passwd',
      '../x',
      'files/../../x',
      'a//b',
      'files\\x',
      'SOLUTION.md',
      'docs/solution.MD',
      '',
    ])
      expect(ManifestFilePath.safeParse(bad).success).toBe(false);
  });

  it('image names follow the build convention', () => {
    expect(challengeImageName('web-jwt-none')).toBe('flaghub/chal-web-jwt-none:latest');
    expect(hostImageName('lab-corp-breach', 'web')).toBe('flaghub/chal-lab-corp-breach-web:latest');
  });

  it('a v2 manifest rejects duplicate files', () => {
    const r = parseChallengeManifest({
      schema: 2,
      slug: 'dup-files',
      title: 'Dup',
      category: 'web',
      difficulty: 'EASY',
      description: 'x',
      flags: [{ name: 'flag', type: 'DYNAMIC', env: 'FLAG' }],
      deploy: {
        kind: 'single',
        hosts: [
          {
            name: 'main',
            image: 'flaghub/chal-dup-files',
            expose: [{ port: 80, protocol: 'http' }],
          },
        ],
      },
      files: ['files/a.txt', 'files/a.txt'],
    });
    expect(r.success).toBe(false);
    if (!r.success) {
      expect(r.error.issues.some((i) => i.message === 'Duplicate file')).toBe(true);
    }
  });
});
