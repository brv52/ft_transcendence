import { challengeValue, rankScores, type ScoringParams } from '@flaghub/shared';

/** Scoring works per flag (§12.1): every flag decays on its own solve count. */
export interface BoardInput {
  flags: (ScoringParams & { id: string; challengeId: string })[];
  solves: {
    flagId: string;
    challengeId: string;
    teamId: string;
    createdAt: Date;
    byAdmin: boolean;
  }[];
  unlocks: { teamId: string; cost: number; createdAt: Date }[];
  teams: { id: string; name: string; slug: string; avatarFileId: string | null }[];
}

export interface BoardRow {
  rank: number;
  team: { id: string; name: string; slug: string; avatarFileId: string | null };
  score: number;
  /** Captured flags. */
  solves: number;
  lastSolveAt: Date | null;
}

export interface FlagStat {
  solves: number;
  value: number;
}

/** Current (retroactive) value and non-admin solve count per flag. */
export function flagStats(input: Pick<BoardInput, 'flags' | 'solves'>): Map<string, FlagStat> {
  const counts = new Map<string, number>();
  for (const s of input.solves) {
    if (!s.byAdmin) counts.set(s.flagId, (counts.get(s.flagId) ?? 0) + 1);
  }
  const stats = new Map<string, FlagStat>();
  for (const f of input.flags) {
    const solves = counts.get(f.id) ?? 0;
    stats.set(f.id, { solves, value: challengeValue(f, solves) });
  }
  return stats;
}

/**
 * Teams that hold every flag of a challenge (non-admin solves), with the time of the last missing
 * flag: challengeId → teamId → completedAt.
 */
export function completions(
  input: Pick<BoardInput, 'flags' | 'solves'>,
): Map<string, Map<string, Date>> {
  const flagCount = new Map<string, number>();
  for (const f of input.flags)
    flagCount.set(f.challengeId, (flagCount.get(f.challengeId) ?? 0) + 1);
  const known = new Set(input.flags.map((f) => f.id));
  const held = new Map<string, { flags: Set<string>; last: Date }>();
  for (const s of input.solves) {
    if (s.byAdmin || !known.has(s.flagId)) continue;
    const key = `${s.challengeId}\u0000${s.teamId}`;
    const h = held.get(key) ?? { flags: new Set<string>(), last: s.createdAt };
    h.flags.add(s.flagId);
    if (s.createdAt > h.last) h.last = s.createdAt;
    held.set(key, h);
  }
  const out = new Map<string, Map<string, Date>>();
  for (const [key, h] of held) {
    const [challengeId, teamId] = key.split('\u0000') as [string, string];
    if (h.flags.size !== flagCount.get(challengeId)) continue;
    const teams = out.get(challengeId) ?? new Map<string, Date>();
    teams.set(teamId, h.last);
    out.set(challengeId, teams);
  }
  return out;
}

export interface ChallengeStat {
  /** Teams that completed the challenge. */
  solves: number;
  /** Σ current flag values. */
  value: number;
  flags: Map<string, FlagStat>;
}

/** Per challenge: Σ current flag values, completion count and the per-flag stats. */
export function challengeStats(
  input: Pick<BoardInput, 'flags' | 'solves'>,
): Map<string, ChallengeStat> {
  const perFlag = flagStats(input);
  const done = completions(input);
  const stats = new Map<string, ChallengeStat>();
  for (const f of input.flags) {
    const s = stats.get(f.challengeId) ?? {
      solves: done.get(f.challengeId)?.size ?? 0,
      value: 0,
      flags: new Map<string, FlagStat>(),
    };
    const fs = perFlag.get(f.id)!;
    s.value += fs.value;
    s.flags.set(f.id, fs);
    stats.set(f.challengeId, s);
  }
  return stats;
}

/**
 * Team score = Σ current value of captured flags − Σ unlocked hint costs. Solves of flags not in
 * `input.flags` (e.g. drafts) are ignored. Ranked with the shared tie-break rules.
 */
export function computeBoard(input: BoardInput): BoardRow[] {
  const stats = flagStats(input);
  const acc = new Map(
    input.teams.map((t) => [t.id, { score: 0, solves: 0, last: null as Date | null }]),
  );
  for (const s of input.solves) {
    const value = stats.get(s.flagId)?.value;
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

/** Score-over-time series for the given teams, using current flag values. */
export function computeGraph(input: BoardInput, teamIds: string[]) {
  const stats = flagStats(input);
  return teamIds.map((teamId) => {
    const events = [
      ...input.solves
        .filter((s) => s.teamId === teamId && stats.has(s.flagId))
        .map((s) => ({ t: s.createdAt, delta: stats.get(s.flagId)!.value })),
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
