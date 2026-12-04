/** Default categories (§16): slugs are referenced by challenge.yml files. */
export const DEFAULT_CATEGORIES = [
  { slug: 'web', name: 'Web', color: '#3b82f6', order: 0 },
  { slug: 'crypto', name: 'Crypto', color: '#a855f7', order: 1 },
  { slug: 'pwn', name: 'Pwn', color: '#ef4444', order: 2 },
  { slug: 'reversing', name: 'Reversing', color: '#f59e0b', order: 3 },
  { slug: 'forensics', name: 'Forensics', color: '#14b8a6', order: 4 },
  { slug: 'misc', name: 'Misc', color: '#64748b', order: 5 },
  { slug: 'machine', name: 'Machine', color: '#22c55e', order: 6 },
  { slug: 'lab', name: 'Lab', color: '#ec4899', order: 7 },
] as const;

/**
 * Demo accounts (only when SEED_DEMO_DATA=true). All share DEMO_PASSWORD so
 * evaluators can log in as any of them.
 */
export const DEMO_PASSWORD = 'FlagHub-demo-2026';

export const DEMO_AUTHOR = { username: 'author', email: 'author@flaghub.local' } as const;

export const DEMO_TEAMS = [
  { name: 'Null Pointers', slug: 'null-pointers', members: ['neo', 'trinity', 'morpheus'] },
  { name: 'Segfault Squad', slug: 'segfault-squad', members: ['ada', 'grace', 'linus'] },
  { name: 'Root Cause', slug: 'root-cause', members: ['alan', 'margaret'] },
] as const;

/**
 * Historical demo solves (scoreboard graph). `member` indexes DEMO_TEAMS[].members by join order.
 * Slugs refer to the seed challenges in `challenges/`.
 */
export const DEMO_SOLVES: readonly {
  team: string;
  member: number;
  challenge: string;
  hoursAgo: number;
  /** Flags captured by this entry (default: every flag of the challenge). */
  flags?: readonly string[];
}[] = [
  { team: 'null-pointers', member: 0, challenge: 'misc-sanity', hoursAgo: 20 },
  { team: 'segfault-squad', member: 1, challenge: 'misc-sanity', hoursAgo: 19.5 },
  { team: 'root-cause', member: 0, challenge: 'misc-sanity', hoursAgo: 19 },
  { team: 'segfault-squad', member: 0, challenge: 'forensics-pcap', hoursAgo: 16 },
  { team: 'null-pointers', member: 1, challenge: 'crypto-xor', hoursAgo: 15 },
  { team: 'root-cause', member: 1, challenge: 'crypto-xor', hoursAgo: 11 },
  { team: 'null-pointers', member: 2, challenge: 'web-sqli-login', hoursAgo: 9 },
  { team: 'segfault-squad', member: 2, challenge: 'crypto-xor', hoursAgo: 7 },
  { team: 'null-pointers', member: 0, challenge: 'forensics-pcap', hoursAgo: 5 },
  { team: 'segfault-squad', member: 0, challenge: 'pwn-bof-basic', hoursAgo: 3 },
  { team: 'root-cause', member: 0, challenge: 'web-sqli-login', hoursAgo: 2 },
  { team: 'null-pointers', member: 1, challenge: 'web-jwt-none', hoursAgo: 1 },
];
