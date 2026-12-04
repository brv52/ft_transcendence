import type { AchievementTier } from '@flaghub/shared';
import {
  Award,
  Crown,
  Droplet,
  EyeOff,
  Flag,
  Flame,
  type LucideIcon,
  Medal,
  Moon,
  ShieldCheck,
  Timer,
  Users,
} from 'lucide-react';
import { cn } from '@/lib/utils';

/** Achievement icons are stored as lucide names (§9); unknown names fall back to a generic award. */
const ICONS: Record<string, LucideIcon> = {
  flag: Flag,
  droplet: Droplet,
  flame: Flame,
  medal: Medal,
  moon: Moon,
  'eye-off': EyeOff,
  users: Users,
  'shield-check': ShieldCheck,
  timer: Timer,
  crown: Crown,
};

const TIER_CLASS: Record<AchievementTier, string> = {
  bronze: 'border-tier-bronze/50 bg-tier-bronze/15 text-tier-bronze',
  silver: 'border-tier-silver/50 bg-tier-silver/15 text-tier-silver',
  gold: 'border-tier-gold/50 bg-tier-gold/15 text-tier-gold',
};

export function AchievementIcon({
  icon,
  tier,
  size = 'md',
  locked,
  animate,
}: {
  icon: string;
  tier: AchievementTier;
  size?: 'sm' | 'md' | 'lg';
  locked?: boolean;
  animate?: boolean;
}) {
  const Icon = ICONS[icon] ?? Award;
  return (
    <span
      className={cn(
        'inline-flex shrink-0 items-center justify-center rounded-full border',
        size === 'sm' ? 'h-6 w-6' : size === 'lg' ? 'h-14 w-14' : 'h-10 w-10',
        locked ? 'border-border bg-muted text-muted-fg opacity-60' : TIER_CLASS[tier],
        animate && 'motion-safe:animate-badge-pop',
      )}
      aria-hidden
    >
      <Icon className={size === 'sm' ? 'h-3.5 w-3.5' : size === 'lg' ? 'h-7 w-7' : 'h-5 w-5'} />
    </span>
  );
}
