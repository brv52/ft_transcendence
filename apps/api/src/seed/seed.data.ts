/** Default categories (§16): slugs are referenced by challenge.yml files. */
export const DEFAULT_CATEGORIES = [
  { slug: 'web', name: 'Web', color: '#3b82f6', order: 0 },
  { slug: 'crypto', name: 'Crypto', color: '#a855f7', order: 1 },
  { slug: 'pwn', name: 'Pwn', color: '#ef4444', order: 2 },
  { slug: 'reversing', name: 'Reversing', color: '#f59e0b', order: 3 },
  { slug: 'forensics', name: 'Forensics', color: '#14b8a6', order: 4 },
  { slug: 'misc', name: 'Misc', color: '#64748b', order: 5 },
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
