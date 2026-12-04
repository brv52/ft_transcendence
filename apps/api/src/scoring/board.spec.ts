import {
  type BoardInput,
  challengeStats,
  completions,
  computeBoard,
  computeGraph,
  flagStats,
} from './board';

const d = (m: number) => new Date(Date.UTC(2026, 0, 1, 0, m));
const team = (id: string) => ({ id, name: id.toUpperCase(), slug: id, avatarFileId: null });
const dyn = { scoringType: 'DYNAMIC' as const, initialValue: 500, minimumValue: 100, decay: 20 };

function input(over: Partial<BoardInput> = {}): BoardInput {
  return {
    flags: [
      { id: 'c1', challengeId: 'c1', ...dyn },
      {
        id: 'c2',
        challengeId: 'c2',
        scoringType: 'STATIC',
        initialValue: 200,
        minimumValue: 200,
        decay: 1,
      },
    ],
    solves: [],
    unlocks: [],
    teams: [team('a'), team('b'), team('c')],
    ...over,
  };
}

describe('challengeStats', () => {
  it('applies the CTFd formula to non-admin solves (known values)', () => {
    const solves = ['a', 'b', 'c'].map((t, i) => ({
      flagId: 'c1',
      challengeId: 'c1',
      teamId: t,
      createdAt: d(i),
      byAdmin: false,
    }));
    // value(3) = ceil(((100-500)/400)·9 + 500) = 491
    expect(flagStats(input({ solves })).get('c1')).toEqual({ solves: 3, value: 491 });
    expect(challengeStats(input({ solves })).get('c1')).toMatchObject({ solves: 3, value: 491 });
    const withAdmin = [
      ...solves,
      { flagId: 'c1', challengeId: 'c1', teamId: 'a', createdAt: d(9), byAdmin: true },
    ];
    expect(challengeStats(input({ solves: withAdmin })).get('c1')?.solves).toBe(3);
    expect(challengeStats(input()).get('c2')).toMatchObject({ solves: 0, value: 200 });
  });

  it('reaches the minimum at `decay` solves and never goes below', () => {
    const solves = Array.from({ length: 25 }, (_, i) => ({
      flagId: 'c1',
      challengeId: 'c1',
      teamId: `t${i}`,
      createdAt: d(i),
      byAdmin: false,
    }));
    expect(challengeStats(input({ solves })).get('c1')?.value).toBe(100);
  });
});

describe('computeBoard', () => {
  it('sums retroactive values minus hint costs and ranks with tie-breaks', () => {
    const board = computeBoard(
      input({
        solves: [
          { flagId: 'c1', challengeId: 'c1', teamId: 'a', createdAt: d(5), byAdmin: false },
          { flagId: 'c1', challengeId: 'c1', teamId: 'b', createdAt: d(1), byAdmin: false },
          { flagId: 'c2', challengeId: 'c2', teamId: 'b', createdAt: d(2), byAdmin: false },
        ],
        unlocks: [{ teamId: 'b', cost: 50, createdAt: d(3) }],
      }),
    );
    // value(c1, 2 solves) = ceil(-1·4 + 500) = 496
    expect(board.map((r) => [r.team.id, r.score, r.solves, r.rank])).toEqual([
      ['b', 496 + 200 - 50, 2, 1],
      ['a', 496, 1, 2],
      ['c', 0, 0, 3],
    ]);
    expect(board[0]!.lastSolveAt).toEqual(d(2));
    expect(board[2]!.lastSolveAt).toBeNull();
  });

  it('ties on score are broken by the earlier last solve', () => {
    const board = computeBoard(
      input({
        solves: [
          { flagId: 'c2', challengeId: 'c2', teamId: 'a', createdAt: d(10), byAdmin: false },
          { flagId: 'c2', challengeId: 'c2', teamId: 'b', createdAt: d(4), byAdmin: false },
        ],
      }),
    );
    expect(board.slice(0, 2).map((r) => r.team.id)).toEqual(['b', 'a']);
  });

  it('can go negative with hint costs and ignores unknown challenges/teams', () => {
    const board = computeBoard(
      input({
        solves: [
          { flagId: 'draft', challengeId: 'draft', teamId: 'a', createdAt: d(1), byAdmin: false },
          { flagId: 'c2', challengeId: 'c2', teamId: 'ghost', createdAt: d(1), byAdmin: false },
        ],
        unlocks: [
          { teamId: 'a', cost: 30, createdAt: d(1) },
          { teamId: 'ghost', cost: 5, createdAt: d(1) },
        ],
      }),
    );
    expect(board.find((r) => r.team.id === 'a')).toMatchObject({ score: -30, solves: 0 });
    expect(board).toHaveLength(3);
  });
});

describe('computeGraph', () => {
  it('produces cumulative points ordered by time (c1 worth 499 with one solve)', () => {
    const g = computeGraph(
      input({
        solves: [
          { flagId: 'c2', challengeId: 'c2', teamId: 'a', createdAt: d(3), byAdmin: false },
          { flagId: 'c1', challengeId: 'c1', teamId: 'a', createdAt: d(1), byAdmin: false },
        ],
        unlocks: [{ teamId: 'a', cost: 50, createdAt: d(2) }],
      }),
      ['a', 'b'],
    );
    expect(g[0]).toEqual({
      teamId: 'a',
      name: 'A',
      points: [
        { t: d(1).toISOString(), score: 499 },
        { t: d(2).toISOString(), score: 449 },
        { t: d(3).toISOString(), score: 649 },
      ],
    });
    expect(g[1]).toEqual({ teamId: 'b', name: 'B', points: [] });
    expect(computeGraph(input(), ['missing'])[0]!.name).toBe('');
  });
});

describe('multi-flag challenges', () => {
  const m = (over: Partial<BoardInput> = {}) =>
    input({
      flags: [
        { id: 'u', challengeId: 'm', ...dyn, initialValue: 200, minimumValue: 50 },
        { id: 'r', challengeId: 'm', ...dyn, initialValue: 400, minimumValue: 100 },
      ],
      ...over,
    });
  const solve = (flagId: string, teamId: string, min: number, byAdmin = false) => ({
    flagId,
    challengeId: 'm',
    teamId,
    createdAt: d(min),
    byAdmin,
  });

  it('values every flag on its own solve count and sums them per challenge', () => {
    const solves = [solve('u', 'a', 1), solve('u', 'b', 2), solve('r', 'a', 3)];
    const fs = flagStats(m({ solves }));
    // u: ceil(-150/400·4 + 200) = 199 ; r: ceil(-300/400·1 + 400) = 400
    expect(fs.get('u')).toEqual({ solves: 2, value: 199 });
    expect(fs.get('r')).toEqual({ solves: 1, value: 400 });
    expect(challengeStats(m({ solves })).get('m')).toMatchObject({ solves: 1, value: 599 });
  });

  it('a challenge is completed only with every flag, at the last flag time', () => {
    const solves = [
      solve('r', 'a', 5),
      solve('u', 'a', 2),
      solve('u', 'b', 1),
      solve('r', 'c', 1, true),
      solve('u', 'c', 2),
      solve('ghost', 'b', 3),
    ];
    const done = completions(m({ solves }));
    expect([...(done.get('m')?.entries() ?? [])]).toEqual([['a', d(5)]]);
  });

  it('partial progress scores the captured flags only', () => {
    const board = computeBoard(
      m({ solves: [solve('u', 'a', 1), solve('r', 'b', 2), solve('u', 'b', 3)] }),
    );
    expect(board.map((r) => [r.team.id, r.score, r.solves])).toEqual([
      ['b', 400 + 199, 2],
      ['a', 199, 1],
      ['c', 0, 0],
    ]);
  });
});
