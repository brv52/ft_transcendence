import type { LevelProgress } from '@flaghub/shared';

export function LevelBar({ progress: p }: { progress: LevelProgress }) {
  const pct = Math.round(p.progress * 100);
  return (
    <div className="space-y-1">
      <div className="flex justify-between text-xs">
        <span className="font-medium">Level {p.level}</span>
        <span className="text-muted-fg">
          {p.xp} / {p.xpForNext} XP
        </span>
      </div>
      <div
        className="h-2 overflow-hidden rounded-full bg-muted"
        role="progressbar"
        aria-label={`Level ${p.level} progress`}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={pct}
      >
        <div
          className="h-full rounded-full bg-primary transition-[width]"
          style={{ width: `${pct}%` }}
        />
      </div>
    </div>
  );
}
