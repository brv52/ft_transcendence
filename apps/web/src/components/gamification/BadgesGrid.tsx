import type { AchievementStat, UnlockedAchievement } from '@flaghub/shared';
import { cn } from '@/lib/utils';
import { AchievementIcon } from './AchievementIcon';

/** Every achievement; unlocked ones in their tier colour with the date, the rest greyed out. */
export function BadgesGrid({
  all,
  unlocked,
}: {
  all: AchievementStat[] | undefined;
  unlocked: UnlockedAchievement[];
}) {
  const have = new Map(unlocked.map((a) => [a.code, a]));
  // Before /achievements loads (or if it fails), still show what was unlocked.
  const items = all ?? unlocked.map((a) => ({ ...a, unlockedCount: 0, unlockPct: 0 }));
  const sorted = [...items].sort((a, b) => Number(have.has(b.code)) - Number(have.has(a.code)));
  return (
    <ul className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3" aria-label="Achievements">
      {sorted.map((a) => {
        const u = have.get(a.code);
        return (
          <li
            key={a.code}
            className={cn(
              'flex items-start gap-3 rounded-lg border border-border p-3',
              !u && 'opacity-70',
            )}
            aria-label={`${a.name}${u ? ', unlocked' : ', locked'}`}
          >
            <AchievementIcon icon={a.icon} tier={a.tier} locked={!u} />
            <div className="min-w-0 flex-1">
              <p className="font-medium">{a.name}</p>
              <p className="text-xs text-muted-fg">{a.description}</p>
              <p className="mt-1 text-xs text-muted-fg">
                {u ? `Unlocked ${new Date(u.unlockedAt).toLocaleDateString()}` : `${a.xpReward} XP`}
                {all && ` · ${a.unlockPct}% of players`}
              </p>
            </div>
          </li>
        );
      })}
    </ul>
  );
}
