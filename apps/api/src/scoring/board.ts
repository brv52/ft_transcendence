import { challengeValue, rankScores, type ScoringParams } from '@flaghub/shared';

export interface BoardInput {
  challenges: (ScoringParams & { id: string })[];
  solves: { challengeId: string; teamId: string; createdAt: Date; byAdmin: boolean }[];
  unlocks: { teamId: string; cost: number; createdAt: Date }[];
  teams: { id: string; name: string; slug: string; avatarFileId: string | null }[];
}

export interface BoardRow {
  rank: number;
  team: { id: string; name: string; slug: string; avatarFileId: string | null };
  score: number;
  solves: number;
  lastSolveAt: Date | null;
}

/** Current (retroactive) value and non-admin solve count per challenge (§12.1). */
export function challengeStats(input: Pick<BoardInput, 'challenges' | 'solves'>) {
  const counts = new Map<string, number>();
  for (const s of input.solves) {
    if (!s.byAdmin) counts.set(s.challengeId, (counts.get(s.challengeId) ?? 0) + 1);
  }
  const stats = new Map<string, { solves: number; value: number }>();
  for (const c of input.challenges) {
    const solves = counts.get(c.id) ?? 0;
    stats.set(c.id, { solves, value: challengeValue(c, solves) });
  }
  return stats;
}

/**
 * Team score = Σ current value of solved challenges − Σ unlocked hint costs. Solves of challenges
 * not in `input.challenges` (e.g. drafts) are ignored. Ranked with the shared tie-break rules.
 */
export function computeBoard(input: BoardInput): BoardRow[] {
  const stats = challengeStats(input);
  const acc = new Map(
    input.teams.map((t) => [t.id, { score: 0, solves: 0, last: null as Date | null }]),
  );
  for (const s of input.solves) {
    const value = stats.get(s.challengeId)?.value;
    const row = acc.get(s.teamId);
    if (value === undefined || !row) continue;
    row.score += value;
    row.solves += 1;
    if (!row.last || s.createdAt > row.last) row.last = s.createdAt;
  }
  for (const u of input.unlocks) {
    const row = acc.get(u.teamId);
    if (row) row.score -= u.cost;
  }
  const teams = new Map(input.teams.map((t) => [t.id, t]));
  return rankScores(
    [...acc.entries()].map(([teamId, r]) => ({
      teamId,
      score: r.score,
      lastSolveAt: r.last,
      solves: r.solves,
    })),
  ).map((r) => ({
    rank: r.rank,
    team: teams.get(r.teamId)!,
    score: r.score,
    solves: r.solves,
    lastSolveAt: r.lastSolveAt,
  }));
}

/** Score-over-time series for the given teams, using current challenge values. */
export function computeGraph(input: BoardInput, teamIds: string[]) {
  const stats = challengeStats(input);
  return teamIds.map((teamId) => {
    const events = [
      ...input.solves
        .filter((s) => s.teamId === teamId && stats.has(s.challengeId))
        .map((s) => ({ t: s.createdAt, delta: stats.get(s.challengeId)!.value })),
      ...input.unlocks
        .filter((u) => u.teamId === teamId)
        .map((u) => ({ t: u.createdAt, delta: -u.cost })),
    ].sort((a, b) => a.t.getTime() - b.t.getTime());
    let score = 0;
    const points = events.map((e) => ({ t: e.t.toISOString(), score: (score += e.delta) }));
    const team = input.teams.find((t) => t.id === teamId);
    return { teamId, name: team?.name ?? '', points };
  });
}
