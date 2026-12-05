import {
  type ChallengeCard,
  type ChallengeDetail,
  type ChallengeFlagView,
  type InstanceView,
  NO_DEPLOY,
} from '@flaghub/shared';
import type { CategoryView } from '@/lib/queries';

/** A single implicit flag, as the API returns for a one-flag challenge. */
const oneFlag = (value = 100, solves = 3, solvedByMyTeam = false): ChallengeFlagView[] => [
  { name: 'flag', label: 'Flag', value, solves, solvedByMyTeam },
];

export const TEAM = { id: 't-1', name: 'pwners', slug: 'pwners', role: 'CAPTAIN' };

export const categories: CategoryView[] = [
  { id: 'c1', slug: 'web', name: 'Web', color: '#0ea5e9', order: 1, challengeCount: 2 },
  { id: 'c2', slug: 'crypto', name: 'Crypto', color: '#a855f7', order: 2, challengeCount: 1 },
];

export function card(over: Partial<ChallengeCard> = {}): ChallengeCard {
  return {
    id: 'ch-1',
    slug: 'sqli-101',
    title: 'SQLi 101',
    category: 'web',
    difficulty: 'EASY',
    value: 100,
    solves: 3,
    solvedByMyTeam: false,
    instanceType: 'NONE',
    hasFiles: false,
    deployKind: 'NONE',
    security: 'STRICT',
    flags: oneFlag(),
    completedByMyTeam: false,
    ...over,
  };
}

export const cards: ChallengeCard[] = [
  card({
    id: 'ch-3',
    slug: 'rsa',
    title: 'Tiny RSA',
    category: 'crypto',
    difficulty: 'HARD',
    value: 400,
    solves: 1,
  }),
  card(),
  card({
    id: 'ch-2',
    slug: 'xss',
    title: 'XSS Me',
    difficulty: 'MEDIUM',
    value: 250,
    solves: 1,
    solvedByMyTeam: true,
    completedByMyTeam: true,
    flags: oneFlag(250, 1, true),
    instanceType: 'HTTP',
    hasFiles: true,
  }),
];

export function detail(over: Partial<ChallengeDetail> = {}): ChallengeDetail {
  const base: ChallengeDetail = {
    id: 'ch-1',
    slug: 'sqli-101',
    title: 'SQLi 101',
    description:
      '## Login bypass\n\nFind the [docs](https://example.com).\n\n<script>alert(1)</script><img src=x onerror="alert(1)">',
    category: { slug: 'web', name: 'Web', color: '#0ea5e9' },
    difficulty: 'EASY',
    author: 'author1',
    value: 100,
    solves: 3,
    solvedByMyTeam: false,
    flagFormat: null,
    instanceType: 'NONE',
    files: [],
    hints: [],
    instance: null,
    deployKind: 'NONE',
    security: 'STRICT',
    flags: oneFlag(),
    completedByMyTeam: false,
    deploy: { kind: 'NONE', security: 'STRICT', attackbox: false, hosts: [] },
  };
  const c = { ...base, ...over };
  // Derive v2 fields from the legacy overrides so existing single-flag tests stay valid.
  if (!('deployKind' in over)) c.deployKind = c.instanceType === 'NONE' ? 'NONE' : 'SINGLE';
  if (!('deploy' in over)) {
    c.deploy =
      c.instanceType === 'NONE'
        ? { kind: 'NONE', security: 'STRICT', attackbox: false, hosts: [] }
        : {
            kind: 'SINGLE',
            security: 'STRICT',
            attackbox: false,
            hosts: [{ name: 'main', entry: true, exposed: true }],
          };
  }
  if (!('completedByMyTeam' in over)) c.completedByMyTeam = c.solvedByMyTeam;
  if (!('flags' in over)) c.flags = oneFlag(c.value, c.solves, c.solvedByMyTeam);
  return c;
}

export function instance(over: Partial<InstanceView> = {}): InstanceView {
  return {
    id: 'i-1',
    challengeId: 'ch-1',
    challengeTitle: 'SQLi 101',
    status: 'RUNNING',
    host: 'ctf.local',
    port: 31337,
    connection: 'http://ctf.local:31337',
    expiresAt: new Date(Date.now() + 30 * 60_000).toISOString(),
    createdAt: new Date().toISOString(),
    error: null,
    kind: 'SINGLE',
    endpoints: [
      {
        hostName: 'main',
        host: 'ctf.local',
        port: 31337,
        protocol: 'http',
        label: 'Web',
        connection: 'http://ctf.local:31337',
      },
    ],
    hosts: [{ name: 'main', entry: true, exposed: true }],
    ...over,
  };
}

export function attackbox(over: Record<string, unknown> = {}) {
  return {
    id: 'abx-1',
    status: 'RUNNING',
    ips: [
      { network: 'fh-term-t1', ip: '172.30.0.2', label: 'Terminal' },
      { network: 'fh-i1-dmz', ip: '172.20.0.5', instanceId: 'i-1', label: 'Corp Breach · dmz' },
    ],
    expiresAt: new Date(Date.now() + 60 * 60_000).toISOString(),
    createdAt: new Date().toISOString(),
    sessions: 0,
    startedBy: { id: 'u-1', username: 'alice' },
    error: null,
    ...over,
  };
}

export function teamDetail(over: Record<string, unknown> = {}) {
  return {
    id: 't-1',
    name: 'pwners',
    slug: 'pwners',
    description: 'We pwn things',
    avatarUrl: null,
    createdAt: '2026-01-01T00:00:00.000Z',
    score: 420,
    rank: 2,
    members: [
      {
        id: 'u-1',
        username: 'alice',
        avatarUrl: null,
        role: 'CAPTAIN',
        joinedAt: '2026-01-01T00:00:00.000Z',
      },
      {
        id: 'u-2',
        username: 'bob',
        avatarUrl: '/api/v1/files/b',
        role: 'MEMBER',
        joinedAt: '2026-01-02T00:00:00.000Z',
      },
    ],
    solves: [
      {
        challenge: { id: 'ch-1', slug: 'sqli-101', title: 'SQLi 101', category: 'web' },
        user: { id: 'u-2', username: 'bob' },
        firstBlood: true,
        createdAt: '2026-01-03T00:00:00.000Z',
      },
    ],
    ...over,
  };
}

export const achievementStats = [
  {
    code: 'FIRST_SOLVE',
    name: 'Hello, World',
    description: 'Solve your first challenge',
    icon: 'flag',
    tier: 'bronze',
    xpReward: 25,
    unlockedCount: 3,
    unlockPct: 30,
  },
  {
    code: 'FIRST_BLOOD',
    name: 'First Blood',
    description: 'Be first',
    icon: 'droplet',
    tier: 'gold',
    xpReward: 100,
    unlockedCount: 1,
    unlockPct: 10,
  },
  {
    code: 'MYSTERY',
    name: 'Mystery',
    description: 'Unknown icon',
    icon: 'nope',
    tier: 'silver',
    xpReward: 5,
    unlockedCount: 0,
    unlockPct: 0,
  },
];

export function profile(over: Record<string, unknown> = {}) {
  return {
    id: 'u-2',
    username: 'bob',
    bio: 'Reverser\nand pwner',
    country: 'FR',
    role: 'AUTHOR',
    avatarUrl: null,
    createdAt: '2026-01-01T00:00:00.000Z',
    xp: 150,
    level: 2,
    xpForCurrent: 100,
    xpForNext: 400,
    progress: 50 / 300,
    team: { id: 't-1', name: 'pwners', slug: 'pwners', role: 'CAPTAIN' },
    solves: [
      {
        challenge: { id: 'ch-1', slug: 'sqli-101', title: 'SQLi 101', category: 'web' },
        firstBlood: false,
        createdAt: '2026-01-03T00:00:00.000Z',
      },
    ],
    achievements: [
      {
        code: 'FIRST_SOLVE',
        name: 'Hello, World',
        description: 'Solve your first challenge',
        icon: 'flag',
        tier: 'bronze',
        xpReward: 25,
        unlockedAt: '2026-01-03T00:00:00.000Z',
      },
    ],
    ...over,
  };
}

export function notification(
  type: string,
  payload: Record<string, unknown>,
  over: Record<string, unknown> = {},
) {
  return {
    id: `n-${type}-${Math.random().toString(36).slice(2, 6)}`,
    type,
    payload,
    readAt: null as string | null,
    createdAt: '2026-01-03T10:00:00.000Z',
    ...over,
  };
}

export const CAT_WEB = '11111111-1111-4111-8111-111111111111';
export const CAT_CRYPTO = '22222222-2222-4222-8222-222222222222';
export const authorCategories = [
  { id: CAT_WEB, slug: 'web', name: 'Web', color: '#0ea5e9', order: 1, challengeCount: 2 },
  { id: CAT_CRYPTO, slug: 'crypto', name: 'Crypto', color: '#a855f7', order: 2, challengeCount: 1 },
];

export function authorChallenge(over: Record<string, unknown> = {}) {
  return {
    id: 'ac-1',
    slug: 'sqli-101',
    title: 'SQLi 101',
    description: '# Intro\nFind the **flag**.',
    category: { id: CAT_WEB, slug: 'web', name: 'Web' },
    difficulty: 'EASY',
    state: 'DRAFT',
    author: { id: 'u-1', username: 'alice' },
    scoringType: 'DYNAMIC',
    initialValue: 500,
    minimumValue: 100,
    decay: 30,
    flagType: 'STATIC',
    flagSet: true,
    flagRegex: null,
    flagPrefix: 'FLAG',
    instanceType: 'NONE',
    imageName: null,
    internalPort: null,
    instanceTtlSec: null,
    readonlyRootfs: false,
    flags: [],
    deployKind: 'NONE',
    security: 'STRICT',
    attackboxEnabled: false,
    ttlSec: null,
    deploy: NO_DEPLOY,
    hasChecker: false,
    hints: [{ id: 'h1', content: 'Look at the login form', cost: 0, order: 0 }],
    files: [
      {
        id: 'f1',
        name: 'source.zip',
        size: 2048,
        mime: 'application/zip',
        sha256: 'a'.repeat(64),
        url: '/api/v1/files/f1',
      },
    ],
    publishedAt: null,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-02T00:00:00.000Z',
    ...over,
  };
}
