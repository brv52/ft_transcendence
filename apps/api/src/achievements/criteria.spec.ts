import { type SolveFacts, solveAchievementCodes, SPEEDRUN_WINDOW_MS } from './criteria';

const at = (h: number, m = 0) => new Date(2026, 0, 10, h, m);
const base: SolveFacts = {
  personalSolves: 2,
  firstBlood: false,
  solvedAt: at(14),
  difficulty: 'EASY',
  teamHintUnlocks: 0,
  instanceStartedAt: null,
  categoryCode: 'CATEGORY_MASTER_WEB',
  categoryPublished: 5,
  categorySolvedByTeam: 2,
  flagName: 'flag',
  flagCount: 1,
  completed: true,
  isLab: false,
};
const codes = (over: Partial<SolveFacts>) => solveAchievementCodes({ ...base, ...over });

describe('solveAchievementCodes (§12.4)', () => {
  it('FIRST_SOLVE: any solve', () => {
    expect(codes({ personalSolves: 1 })).toEqual(['FIRST_SOLVE']);
    expect(codes({ personalSolves: 0 })).toEqual([]);
  });

  it('FIRST_BLOOD: only for a first blood', () => {
    expect(codes({ firstBlood: true })).toContain('FIRST_BLOOD');
    expect(codes({})).not.toContain('FIRST_BLOOD');
  });

  it('FIVE_SOLVES / TWENTY_SOLVES: thresholds are inclusive', () => {
    expect(codes({ personalSolves: 4 })).not.toContain('FIVE_SOLVES');
    expect(codes({ personalSolves: 5 })).toContain('FIVE_SOLVES');
    expect(codes({ personalSolves: 19 })).not.toContain('TWENTY_SOLVES');
    expect(codes({ personalSolves: 20 })).toEqual(
      expect.arrayContaining(['FIVE_SOLVES', 'TWENTY_SOLVES']),
    );
  });

  it('NIGHT_OWL: 02:00 inclusive to 05:00 exclusive, server time', () => {
    expect(codes({ solvedAt: at(1, 59) })).not.toContain('NIGHT_OWL');
    expect(codes({ solvedAt: at(2, 0) })).toContain('NIGHT_OWL');
    expect(codes({ solvedAt: at(4, 59) })).toContain('NIGHT_OWL');
    expect(codes({ solvedAt: at(5, 0) })).not.toContain('NIGHT_OWL');
  });

  it('NO_HINTS: HARD or INSANE with no team hint unlocked on that challenge', () => {
    expect(codes({ difficulty: 'HARD' })).toContain('NO_HINTS');
    expect(codes({ difficulty: 'INSANE' })).toContain('NO_HINTS');
    expect(codes({ difficulty: 'MEDIUM' })).not.toContain('NO_HINTS');
    expect(codes({ difficulty: 'HARD', teamHintUnlocks: 1 })).not.toContain('NO_HINTS');
  });

  it('SPEEDRUN: within 10 minutes of the instance start, never for an instance started later', () => {
    const solvedAt = at(14);
    const started = (ms: number) => new Date(solvedAt.getTime() - ms);
    expect(codes({ solvedAt, instanceStartedAt: started(SPEEDRUN_WINDOW_MS) })).toContain(
      'SPEEDRUN',
    );
    expect(codes({ solvedAt, instanceStartedAt: started(SPEEDRUN_WINDOW_MS + 1) })).not.toContain(
      'SPEEDRUN',
    );
    expect(codes({ solvedAt, instanceStartedAt: started(-1000) })).not.toContain('SPEEDRUN');
    expect(codes({ solvedAt, instanceStartedAt: null })).not.toContain('SPEEDRUN');
  });

  it('CATEGORY_MASTER: the team holds every published challenge of a category with at least 3', () => {
    expect(codes({ categoryPublished: 3, categorySolvedByTeam: 3 })).toContain(
      'CATEGORY_MASTER_WEB',
    );
    expect(codes({ categoryPublished: 3, categorySolvedByTeam: 2 })).not.toContain(
      'CATEGORY_MASTER_WEB',
    );
    expect(codes({ categoryPublished: 2, categorySolvedByTeam: 2 })).not.toContain(
      'CATEGORY_MASTER_WEB',
    );
  });

  it('TEAM_PLAYER and SECURE are not solve achievements', () => {
    const all = codes({
      personalSolves: 25,
      firstBlood: true,
      solvedAt: at(3),
      difficulty: 'HARD',
      instanceStartedAt: at(2, 55),
      categoryPublished: 3,
      categorySolvedByTeam: 3,
    });
    expect(all).toEqual([
      'FIRST_SOLVE',
      'FIRST_BLOOD',
      'FIVE_SOLVES',
      'TWENTY_SOLVES',
      'NIGHT_OWL',
      'NO_HINTS',
      'SPEEDRUN',
      'CATEGORY_MASTER_WEB',
    ]);
  });

  it('awards the machine and lab achievements (v2)', () => {
    expect(codes({ flagName: 'user', flagCount: 2, completed: false })).toContain('USER_OWN');
    expect(codes({ flagName: 'user', flagCount: 2, completed: false })).not.toContain('FULL_PWN');
    expect(codes({ flagName: 'root', flagCount: 2 })).toEqual(
      expect.arrayContaining(['ROOT_OWN', 'FULL_PWN']),
    );
    expect(codes({ flagCount: 3, isLab: true })).toEqual(
      expect.arrayContaining(['FULL_PWN', 'PIVOT']),
    );
    expect(codes({ isLab: true, completed: false })).not.toContain('PIVOT');
    // A single-flag challenge is never a "full pwn".
    expect(codes({})).not.toContain('FULL_PWN');
  });

  it('completion-only achievements wait for the last flag', () => {
    const partial = codes({
      completed: false,
      flagCount: 2,
      difficulty: 'HARD',
      teamHintUnlocks: 0,
      categoryPublished: 3,
      categorySolvedByTeam: 3,
      instanceStartedAt: new Date(base.solvedAt.getTime() - 60_000),
    });
    expect(partial).not.toEqual(expect.arrayContaining(['NO_HINTS']));
    expect(partial).not.toContain('SPEEDRUN');
    expect(partial).not.toContain(base.categoryCode);
    expect(partial).toContain('FIRST_SOLVE');
  });
});
