import { describe, expect, it } from 'vitest';
import {
  AdminChallengeStateDto,
  AdminUserCreateDto,
  AdminUserListQuery,
  AdminUserUpdateDto,
  AnnouncementCreateDto,
  AdminInstanceListQuery,
  FlagShareAlertQuery,
  AuditLogQuery,
  canTransition,
  CategoryUpsertDto,
  ChallengeListQuery,
  ChallengePatchDto,
  ChallengeUpsertDto,
  CtfConfigUpdateDto,
  FlagSubmitDto,
  HintUpsertDto,
  isValidRegex,
  JoinTeamDto,
  PaginationQuery,
  ProfileUpdateDto,
  QueryBool,
  slugify,
  TeamCreateDto,
  TeamInviteCreateDto,
  TeamListQuery,
  TeamMemberUpdateDto,
  TeamUpdateDto,
  UserListQuery,
} from '../src';

const issuesAt = (r: { success: boolean; error?: { issues: { path: (string | number)[] }[] } }) =>
  r.success ? [] : r.error!.issues.map((i) => i.path.join('.'));

describe('PaginationQuery / QueryBool', () => {
  it('applies defaults and coerces strings', () => {
    expect(PaginationQuery.parse({})).toEqual({ page: 1, pageSize: 20 });
    expect(PaginationQuery.parse({ page: '3', pageSize: '50' })).toEqual({ page: 3, pageSize: 50 });
  });
  it('rejects out-of-range values', () => {
    expect(PaginationQuery.safeParse({ page: '0' }).success).toBe(false);
    expect(PaginationQuery.safeParse({ pageSize: '101' }).success).toBe(false);
    expect(PaginationQuery.safeParse({ page: 'abc' }).success).toBe(false);
    expect(PaginationQuery.safeParse({ page: '1.5' }).success).toBe(false);
  });
  it('QueryBool parses 1/0/true/false', () => {
    expect(QueryBool.parse('1')).toBe(true);
    expect(QueryBool.parse('true')).toBe(true);
    expect(QueryBool.parse(true)).toBe(true);
    expect(QueryBool.parse('0')).toBe(false);
    expect(QueryBool.parse('false')).toBe(false);
    expect(QueryBool.safeParse('yes').success).toBe(false);
  });
});

describe('users schemas', () => {
  it('ProfileUpdateDto upper-cases country and rejects unknown keys', () => {
    expect(ProfileUpdateDto.parse({ country: 'fr' })).toEqual({ country: 'FR' });
    expect(ProfileUpdateDto.parse({ bio: null, country: null })).toEqual({
      bio: null,
      country: null,
    });
    expect(ProfileUpdateDto.safeParse({ role: 'ADMIN' }).success).toBe(false);
    expect(ProfileUpdateDto.safeParse({ country: 'FRA' }).success).toBe(false);
    expect(ProfileUpdateDto.safeParse({ bio: 'x'.repeat(281) }).success).toBe(false);
  });
  it('AdminUserCreateDto defaults role to PLAYER', () => {
    expect(
      AdminUserCreateDto.parse({ email: 'a@b.co', username: 'bob', password: 'Sup3rSecret' }).role,
    ).toBe('PLAYER');
    expect(
      AdminUserCreateDto.safeParse({
        email: 'a@b.co',
        username: 'bob',
        password: 'Sup3rSecret',
        role: 'GOD',
      }).success,
    ).toBe(false);
  });
  it('AdminUserUpdateDto requires at least one field; banned can be null (unban)', () => {
    expect(AdminUserUpdateDto.safeParse({}).success).toBe(false);
    expect(AdminUserUpdateDto.safeParse({ banned: null }).success).toBe(true);
    expect(AdminUserUpdateDto.safeParse({ banned: { reason: 'cheating' } }).success).toBe(true);
    expect(AdminUserUpdateDto.safeParse({ banned: { reason: '' } }).success).toBe(false);
    expect(AdminUserUpdateDto.safeParse({ xp: 99999 }).success).toBe(false);
  });
});

describe('teams schemas', () => {
  it('TeamCreateDto validates name charset and length', () => {
    expect(TeamCreateDto.safeParse({ name: 'Team Rocket.42' }).success).toBe(true);
    expect(TeamCreateDto.parse({ name: '  abc  ' }).name).toBe('abc');
    expect(TeamCreateDto.safeParse({ name: 'ab' }).success).toBe(false);
    expect(TeamCreateDto.safeParse({ name: 'a'.repeat(33) }).success).toBe(false);
    expect(TeamCreateDto.safeParse({ name: '<script>' }).success).toBe(false);
    expect(TeamCreateDto.safeParse({ name: 'abc', description: 'x'.repeat(501) }).success).toBe(
      false,
    );
  });
  it('TeamUpdateDto rejects empty updates', () => {
    expect(TeamUpdateDto.safeParse({}).success).toBe(false);
    expect(TeamUpdateDto.safeParse({ description: null }).success).toBe(true);
  });
  it('JoinTeamDto normalises invite codes to base32 upper case', () => {
    expect(JoinTeamDto.parse({ inviteCode: ' abcdefgh2345 ' }).inviteCode).toBe('ABCDEFGH2345');
    expect(JoinTeamDto.safeParse({ inviteCode: 'ABCDEFGH2341' }).success).toBe(false); // '1' not base32
    expect(JoinTeamDto.safeParse({ inviteCode: 'ABCDEFGH234' }).success).toBe(false);
  });
  it('invite and member update DTOs', () => {
    expect(TeamInviteCreateDto.safeParse({ username: 'bob' }).success).toBe(true);
    expect(TeamMemberUpdateDto.safeParse({ role: 'CAPTAIN' }).success).toBe(true);
    expect(TeamMemberUpdateDto.safeParse({ role: 'MEMBER' }).success).toBe(false);
  });
  it('slugify produces url-safe slugs', () => {
    expect(slugify('Team Rocket.42')).toBe('team-rocket-42');
    expect(slugify('  --Élan Vital--  ')).toBe('elan-vital');
    expect(slugify('a'.repeat(100))).toHaveLength(48);
    expect(slugify('___')).toBe('');
  });
});

describe('ChallengeUpsertDto', () => {
  const base = {
    title: 'Login Bypass',
    slug: 'web-sqli-login',
    description: 'desc',
    categoryId: '6f1c1f0e-7c2b-4b8e-9a51-2b4f5b0f9a11',
    difficulty: 'EASY',
    scoringType: 'DYNAMIC',
    initialValue: 500,
    minimumValue: 100,
    decay: 20,
    flagType: 'STATIC',
    flag: 'FLAG{x}',
    instanceType: 'NONE',
  } as const;

  it('accepts a valid STATIC challenge', () => {
    expect(ChallengeUpsertDto.safeParse(base).success).toBe(true);
  });
  it('requires minimumValue ≤ initialValue', () => {
    expect(issuesAt(ChallengeUpsertDto.safeParse({ ...base, minimumValue: 600 }))).toContain(
      'minimumValue',
    );
  });
  it('requires a flag for STATIC', () => {
    expect(issuesAt(ChallengeUpsertDto.safeParse({ ...base, flag: undefined }))).toContain('flag');
  });
  it('requires a valid regex for REGEX', () => {
    expect(
      issuesAt(ChallengeUpsertDto.safeParse({ ...base, flagType: 'REGEX', flag: undefined })),
    ).toContain('flagRegex');
    expect(
      issuesAt(
        ChallengeUpsertDto.safeParse({ ...base, flagType: 'REGEX', flagRegex: '^FLAG\\{(' }),
      ),
    ).toContain('flagRegex');
    expect(
      ChallengeUpsertDto.safeParse({ ...base, flagType: 'REGEX', flagRegex: '^FLAG\\{[a-z]+\\}$' })
        .success,
    ).toBe(true);
  });
  it('DYNAMIC requires an instance', () => {
    expect(issuesAt(ChallengeUpsertDto.safeParse({ ...base, flagType: 'DYNAMIC' }))).toContain(
      'instanceType',
    );
  });
  it('instances require imageName and internalPort', () => {
    const r = issuesAt(
      ChallengeUpsertDto.safeParse({ ...base, flagType: 'DYNAMIC', instanceType: 'HTTP' }),
    );
    expect(r).toEqual(expect.arrayContaining(['imageName', 'internalPort']));
    expect(
      ChallengeUpsertDto.safeParse({
        ...base,
        flagType: 'DYNAMIC',
        instanceType: 'TCP',
        imageName: 'flaghub/chal-pwn-bof-basic:latest',
        internalPort: 1337,
        instanceTtlSec: 1800,
      }).success,
    ).toBe(true);
  });
  it('validates image name, ports, TTL bounds and description length', () => {
    const inst = { ...base, instanceType: 'HTTP', internalPort: 5000 } as const;
    expect(ChallengeUpsertDto.safeParse({ ...inst, imageName: 'nginx:latest' }).success).toBe(
      false,
    );
    expect(
      ChallengeUpsertDto.safeParse({ ...inst, imageName: 'flaghub/chal-a:1', internalPort: 0 })
        .success,
    ).toBe(false);
    expect(
      ChallengeUpsertDto.safeParse({ ...inst, imageName: 'flaghub/chal-a:1', instanceTtlSec: 299 })
        .success,
    ).toBe(false);
    expect(
      ChallengeUpsertDto.safeParse({ ...inst, imageName: 'flaghub/chal-a:1', instanceTtlSec: 7201 })
        .success,
    ).toBe(false);
    expect(ChallengeUpsertDto.safeParse({ ...base, description: 'x'.repeat(20_001) }).success).toBe(
      false,
    );
  });
  it('rejects bad slugs and non-integer values', () => {
    expect(ChallengeUpsertDto.safeParse({ ...base, slug: 'Web_SQLi' }).success).toBe(false);
    expect(ChallengeUpsertDto.safeParse({ ...base, slug: 'ab' }).success).toBe(false);
    expect(ChallengeUpsertDto.safeParse({ ...base, initialValue: 100.5 }).success).toBe(false);
  });
});

describe('ChallengePatchDto', () => {
  it('allows partial updates without re-sending the flag', () => {
    expect(ChallengePatchDto.safeParse({ title: 'New title' }).success).toBe(true);
    expect(ChallengePatchDto.safeParse({ flagType: 'STATIC' }).success).toBe(true);
  });
  it('still applies cross-field rules on provided fields', () => {
    expect(ChallengePatchDto.safeParse({ initialValue: 100, minimumValue: 200 }).success).toBe(
      false,
    );
    expect(ChallengePatchDto.safeParse({ flagType: 'REGEX', flagRegex: '(' }).success).toBe(false);
    expect(ChallengePatchDto.safeParse({ unknownField: 1 }).success).toBe(false);
  });
});

describe('misc challenge schemas', () => {
  it('FlagSubmitDto length bounds', () => {
    expect(FlagSubmitDto.safeParse({ flag: "FLAG{' OR 1=1}" }).success).toBe(true);
    expect(FlagSubmitDto.safeParse({ flag: '' }).success).toBe(false);
    expect(FlagSubmitDto.safeParse({ flag: 'x'.repeat(257) }).success).toBe(false);
  });
  it('HintUpsertDto defaults and bounds', () => {
    expect(HintUpsertDto.parse({ content: 'try harder' })).toEqual({
      content: 'try harder',
      cost: 0,
      order: 0,
    });
    expect(HintUpsertDto.safeParse({ content: '   ' }).success).toBe(false);
    expect(HintUpsertDto.safeParse({ content: 'x', cost: -1 }).success).toBe(false);
  });
  it('AdminChallengeStateDto forbids REVIEW', () => {
    expect(AdminChallengeStateDto.safeParse({ state: 'PUBLISHED' }).success).toBe(true);
    expect(AdminChallengeStateDto.safeParse({ state: 'REVIEW' }).success).toBe(false);
  });
  it('ChallengeListQuery and CategoryUpsertDto', () => {
    expect(ChallengeListQuery.safeParse({ status: 'solved', difficulty: 'HARD' }).success).toBe(
      true,
    );
    expect(ChallengeListQuery.safeParse({ status: 'maybe' }).success).toBe(false);
    expect(CategoryUpsertDto.parse({ slug: 'web', name: 'Web' }).color).toBe('#64748b');
    expect(CategoryUpsertDto.safeParse({ slug: 'web', name: 'Web', color: 'red' }).success).toBe(
      false,
    );
  });
  it('isValidRegex', () => {
    expect(isValidRegex('^a+$')).toBe(true);
    expect(isValidRegex('[')).toBe(false);
  });
});

describe('canTransition', () => {
  it.each([
    ['author', 'DRAFT', 'REVIEW', true],
    ['author', 'REVIEW', 'DRAFT', true],
    ['author', 'DRAFT', 'PUBLISHED', false],
    ['author', 'REVIEW', 'PUBLISHED', false],
    ['author', 'PUBLISHED', 'DRAFT', false],
    ['admin', 'REVIEW', 'PUBLISHED', true],
    ['admin', 'PUBLISHED', 'ARCHIVED', true],
    ['admin', 'ARCHIVED', 'PUBLISHED', true],
    ['admin', 'PUBLISHED', 'PUBLISHED', false],
    ['admin', 'PUBLISHED', 'REVIEW', false],
  ] as const)('%s: %s → %s = %s', (actor, from, to, expected) => {
    expect(canTransition(actor, from, to)).toBe(expected);
  });
});

describe('admin schemas', () => {
  it('CtfConfigUpdateDto validates the window ordering', () => {
    expect(
      CtfConfigUpdateDto.safeParse({
        startsAt: '2026-01-01T00:00:00Z',
        endsAt: '2026-01-02T00:00:00Z',
      }).success,
    ).toBe(true);
    expect(
      CtfConfigUpdateDto.safeParse({
        startsAt: '2026-01-02T00:00:00Z',
        endsAt: '2026-01-01T00:00:00Z',
      }).success,
    ).toBe(false);
    expect(
      CtfConfigUpdateDto.safeParse({
        startsAt: '2026-01-02T00:00:00Z',
        freezeAt: '2026-01-01T00:00:00Z',
      }).success,
    ).toBe(false);
    expect(
      CtfConfigUpdateDto.safeParse({
        endsAt: '2026-01-02T00:00:00Z',
        freezeAt: '2026-01-03T00:00:00Z',
      }).success,
    ).toBe(false);
    expect(CtfConfigUpdateDto.safeParse({ startsAt: null, endsAt: null }).success).toBe(true);
    expect(CtfConfigUpdateDto.safeParse({ maxTeamSize: 0 }).success).toBe(false);
    expect(CtfConfigUpdateDto.safeParse({ startsAt: 'not-a-date' }).success).toBe(false);
  });
  it('AnnouncementCreateDto and AuditLogQuery', () => {
    expect(AnnouncementCreateDto.safeParse({ title: 'Hi', body: 'Welcome' }).success).toBe(true);
    expect(AnnouncementCreateDto.safeParse({ title: '', body: 'x' }).success).toBe(false);
    expect(AuditLogQuery.safeParse({ actorId: 'nope' }).success).toBe(false);
    expect(AuditLogQuery.parse({ from: '2026-01-01' }).from).toBeInstanceOf(Date);
  });
});

describe('list query schemas', () => {
  it('UserListQuery / TeamListQuery: trimmed optional search with pagination defaults', () => {
    expect(UserListQuery.parse({ q: '  neo ' })).toEqual({ q: 'neo', page: 1, pageSize: 20 });
    expect(TeamListQuery.parse({ page: '2' })).toEqual({ page: 2, pageSize: 20 });
    expect(UserListQuery.safeParse({ q: 'x'.repeat(65) }).success).toBe(false);
  });

  it('AdminUserListQuery coerces banned and validates role', () => {
    expect(AdminUserListQuery.parse({ banned: 'true', role: 'ADMIN' })).toMatchObject({
      banned: true,
      role: 'ADMIN',
    });
    expect(AdminUserListQuery.parse({ banned: '0' }).banned).toBe(false);
    expect(AdminUserListQuery.safeParse({ role: 'GOD' }).success).toBe(false);
  });

  it('AuditLogQuery is paginated and coerces dates', () => {
    const q = AuditLogQuery.parse({ from: '2026-01-01', pageSize: '50' });
    expect(q.from).toBeInstanceOf(Date);
    expect(q.pageSize).toBe(50);
    expect(AuditLogQuery.safeParse({ actorId: 'nope' }).success).toBe(false);
  });

  it('AdminInstanceListQuery parses the active flag from query strings and validates filters', () => {
    expect(AdminInstanceListQuery.parse({ active: 'true' }).active).toBe(true);
    expect(AdminInstanceListQuery.parse({ active: '1' }).active).toBe(true);
    expect(AdminInstanceListQuery.parse({ active: 'false' }).active).toBe(false);
    expect(AdminInstanceListQuery.parse({ active: false }).active).toBe(false);
    expect(AdminInstanceListQuery.parse({}).active).toBeUndefined();
    expect(AdminInstanceListQuery.safeParse({ active: 'yes' }).success).toBe(false);
    expect(AdminInstanceListQuery.safeParse({ status: 'BOGUS' }).success).toBe(false);
    expect(AdminInstanceListQuery.safeParse({ teamId: 'nope' }).success).toBe(false);
    expect(AdminInstanceListQuery.parse({ status: 'RUNNING', page: '2' })).toMatchObject({
      status: 'RUNNING',
      page: 2,
    });
  });

  it('FlagShareAlertQuery filters by resolution and challenge', () => {
    expect(FlagShareAlertQuery.parse({ resolved: '0' }).resolved).toBe(false);
    expect(FlagShareAlertQuery.parse({}).resolved).toBeUndefined();
    expect(FlagShareAlertQuery.safeParse({ challengeId: 'x' }).success).toBe(false);
  });
});
