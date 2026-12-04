import type { ChallengeCard, ChallengeDetail, InstanceView } from '@flaghub/shared';
import type { CategoryView } from '@/lib/queries';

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
    instanceType: 'HTTP',
    hasFiles: true,
  }),
];

export function detail(over: Partial<ChallengeDetail> = {}): ChallengeDetail {
  return {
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
    ...over,
  };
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
    ...over,
  };
}
