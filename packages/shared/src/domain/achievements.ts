import type { AchievementTier } from '../constants/enums';

export interface AchievementDef {
  code: string;
  name: string;
  description: string;
  icon: string;
  tier: AchievementTier;
  xpReward: number;
}

/** Static achievements (§12.4). CATEGORY_MASTER_<cat> entries are generated per category. */
export const ACHIEVEMENTS: readonly AchievementDef[] = [
  {
    code: 'FIRST_SOLVE',
    name: 'Hello, World',
    description: 'Solve your first challenge',
    icon: 'flag',
    tier: 'bronze',
    xpReward: 25,
  },
  {
    code: 'FIRST_BLOOD',
    name: 'First Blood',
    description: 'Be the first to solve a challenge',
    icon: 'droplet',
    tier: 'gold',
    xpReward: 100,
  },
  {
    code: 'FIVE_SOLVES',
    name: 'Getting Warm',
    description: 'Solve 5 challenges',
    icon: 'flame',
    tier: 'bronze',
    xpReward: 50,
  },
  {
    code: 'TWENTY_SOLVES',
    name: 'Veteran',
    description: 'Solve 20 challenges',
    icon: 'medal',
    tier: 'silver',
    xpReward: 100,
  },
  {
    code: 'NIGHT_OWL',
    name: 'Night Owl',
    description: 'Solve a challenge between 02:00 and 05:00 server time',
    icon: 'moon',
    tier: 'bronze',
    xpReward: 25,
  },
  {
    code: 'NO_HINTS',
    name: 'Purist',
    description: 'Solve a HARD or INSANE challenge without any team hint unlocked',
    icon: 'eye-off',
    tier: 'silver',
    xpReward: 75,
  },
  {
    code: 'TEAM_PLAYER',
    name: 'Team Player',
    description: 'Join a team',
    icon: 'users',
    tier: 'bronze',
    xpReward: 10,
  },
  {
    code: 'SECURE',
    name: 'Locked Down',
    description: 'Enable two-factor authentication',
    icon: 'shield-check',
    tier: 'bronze',
    xpReward: 25,
  },
  {
    code: 'SPEEDRUN',
    name: 'Speedrunner',
    description: 'Solve a challenge within 10 minutes of starting its instance',
    icon: 'timer',
    tier: 'silver',
    xpReward: 75,
  },
  {
    code: 'USER_OWN',
    name: 'User Own',
    description: 'Capture a user flag on a machine',
    icon: 'terminal',
    tier: 'bronze',
    xpReward: 50,
  },
  {
    code: 'ROOT_OWN',
    name: 'Root Own',
    description: 'Capture a root flag: privilege escalation complete',
    icon: 'shield-alert',
    tier: 'silver',
    xpReward: 100,
  },
  {
    code: 'FULL_PWN',
    name: 'Full Pwn',
    description: 'Capture the last flag of a multi-flag challenge',
    icon: 'skull',
    tier: 'gold',
    xpReward: 150,
  },
  {
    code: 'PIVOT',
    name: 'Pivot Master',
    description: 'Complete a multi-host lab',
    icon: 'network',
    tier: 'gold',
    xpReward: 200,
  },
];

export const CATEGORY_MASTER_MIN_CHALLENGES = 3;

export function categoryMasterAchievement(category: {
  slug: string;
  name: string;
}): AchievementDef {
  return {
    code: `CATEGORY_MASTER_${category.slug.toUpperCase().replace(/[^A-Z0-9]/g, '_')}`,
    name: `${category.name} Master`,
    description: `Solve every published ${category.name} challenge`,
    icon: 'crown',
    tier: 'gold',
    xpReward: 150,
  };
}
