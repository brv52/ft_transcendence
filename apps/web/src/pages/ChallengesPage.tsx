import { type ChallengeCard, DIFFICULTIES, type Difficulty, isFullCard } from '@flaghub/shared';
import { Users } from 'lucide-react';
import { Suspense, useId, useMemo } from 'react';
import { Link, Outlet, useSearchParams } from 'react-router-dom';
import { ChallengeCardView } from '@/components/challenges/ChallengeCardView';
import { DIFFICULTY_LABEL } from '@/components/challenges/meta';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { Select } from '@/components/ui/select';
import { PageSpinner } from '@/components/ui/spinner';
import { errorMessage } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { useCategories, useChallenges } from '@/lib/queries';

const STATUSES = ['solved', 'unsolved'] as const;
const FALLBACK_COLOR = '#64748b';

/** `/challenges`: grid grouped by category with URL-backed filters (shareable, survive reload). */
export function ChallengesPage() {
  const { me, hasRole } = useAuth();
  const [params, setParams] = useSearchParams();
  const list = useChallenges();
  const cats = useCategories();
  const ids = { category: useId(), difficulty: useId(), status: useId() };

  const filter = {
    category: params.get('category') ?? '',
    difficulty: (DIFFICULTIES as readonly string[]).includes(params.get('difficulty') ?? '')
      ? (params.get('difficulty') as Difficulty)
      : '',
    status: (STATUSES as readonly string[]).includes(params.get('status') ?? '')
      ? (params.get('status') as (typeof STATUSES)[number])
      : '',
  };
  const setFilter = (key: keyof typeof filter, value: string) =>
    setParams(
      (p) => {
        const next = new URLSearchParams(p);
        if (value) next.set(key, value);
        else next.delete(key);
        return next;
      },
      { replace: true },
    );

  const groups = useMemo(() => {
    const rows = (list.data ?? []).filter(
      (c) =>
        (!filter.category || c.category === filter.category) &&
        (!filter.difficulty || c.difficulty === filter.difficulty) &&
        (!filter.status ||
          (isFullCard(c) && (filter.status === 'solved') === (c as ChallengeCard).solvedByMyTeam)),
    );
    const order = cats.data ?? [];
    const slugs = [...new Set(rows.map((c) => c.category))].sort(
      (a, b) =>
        (order.find((x) => x.slug === a)?.order ?? 1e9) -
          (order.find((x) => x.slug === b)?.order ?? 1e9) || a.localeCompare(b),
    );
    return slugs.map((slug) => {
      const meta = order.find((x) => x.slug === slug);
      return {
        slug,
        name: meta?.name ?? slug,
        color: meta?.color ?? FALLBACK_COLOR,
        items: rows.filter((c) => c.category === slug),
      };
    });
  }, [list.data, cats.data, filter.category, filter.difficulty, filter.status]);

  const total = list.data?.length ?? 0;
  const solved = (list.data ?? []).filter((c) => isFullCard(c) && c.solvedByMyTeam).length;
  const filtered = !!(filter.category || filter.difficulty || filter.status);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold">Challenges</h1>
          {list.data && (
            <p className="text-sm text-muted-fg">
              {solved} / {total} solved by your team
            </p>
          )}
        </div>
        <div className="flex flex-wrap items-end gap-3" role="group" aria-label="Filters">
          <div className="grid gap-1">
            <Label htmlFor={ids.category}>Category</Label>
            <Select
              id={ids.category}
              value={filter.category}
              onChange={(e) => setFilter('category', e.target.value)}
            >
              <option value="">All</option>
              {(cats.data ?? []).map((c) => (
                <option key={c.slug} value={c.slug}>
                  {c.name}
                </option>
              ))}
            </Select>
          </div>
          <div className="grid gap-1">
            <Label htmlFor={ids.difficulty}>Difficulty</Label>
            <Select
              id={ids.difficulty}
              value={filter.difficulty}
              onChange={(e) => setFilter('difficulty', e.target.value)}
            >
              <option value="">All</option>
              {DIFFICULTIES.map((d) => (
                <option key={d} value={d}>
                  {DIFFICULTY_LABEL[d]}
                </option>
              ))}
            </Select>
          </div>
          <div className="grid gap-1">
            <Label htmlFor={ids.status}>Status</Label>
            <Select
              id={ids.status}
              value={filter.status}
              onChange={(e) => setFilter('status', e.target.value)}
            >
              <option value="">All</option>
              <option value="unsolved">Unsolved</option>
              <option value="solved">Solved</option>
            </Select>
          </div>
          {filtered && (
            <Button variant="ghost" onClick={() => setParams({}, { replace: true })}>
              Clear
            </Button>
          )}
        </div>
      </div>

      {me && !me.team && !hasRole('ADMIN') && (
        <div className="flex flex-wrap items-center gap-3 rounded-lg border border-warning/40 bg-warning/10 p-4 text-sm">
          <Users className="h-5 w-5 text-warning" aria-hidden />
          <p className="flex-1">
            You are not in a team yet. You need one to submit flags and start instances.
          </p>
          <Button asChild size="sm">
            <Link to="/team">Create or join a team</Link>
          </Button>
        </div>
      )}

      {list.isPending ? (
        <PageSpinner />
      ) : list.isError ? (
        <p role="alert" className="text-danger">
          {errorMessage(list.error)}
        </p>
      ) : groups.length === 0 ? (
        <p className="py-12 text-center text-muted-fg">
          {filtered
            ? 'No challenges match these filters.'
            : 'No challenges have been published yet.'}
        </p>
      ) : (
        groups.map((g) => (
          <section key={g.slug} aria-labelledby={`cat-${g.slug}`} className="space-y-3">
            <h2 id={`cat-${g.slug}`} className="flex items-center gap-2 text-lg font-semibold">
              <span
                className="h-3 w-3 rounded-full"
                style={{ backgroundColor: g.color }}
                aria-hidden
              />
              {g.name}
              <span className="text-sm font-normal text-muted-fg">({g.items.length})</span>
            </h2>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
              {g.items.map((c) => (
                <ChallengeCardView key={c.id} challenge={c} color={g.color} />
              ))}
            </div>
          </section>
        ))
      )}
      {/* The dialog loads lazily; keep the board on screen meanwhile. */}
      <Suspense fallback={null}>
        <Outlet />
      </Suspense>
    </div>
  );
}
