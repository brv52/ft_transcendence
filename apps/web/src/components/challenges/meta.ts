import type { Difficulty } from '@flaghub/shared';

export const DIFFICULTY_LABEL: Record<Difficulty, string> = {
  EASY: 'Easy',
  MEDIUM: 'Medium',
  HARD: 'Hard',
  INSANE: 'Insane',
};

export const DIFFICULTY_CLASS: Record<Difficulty, string> = {
  EASY: 'text-primary',
  MEDIUM: 'text-warning',
  HARD: 'text-danger',
  INSANE: 'text-cat-crypto',
};

export const pts = (n: number) => `${n} ${Math.abs(n) === 1 ? 'pt' : 'pts'}`;
