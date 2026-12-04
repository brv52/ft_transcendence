import { useSearchParams } from 'react-router-dom';

/** `?page=` as a number ≥ 1 (invalid values read as 1) and a setter that keeps other params. */
export function useUrlPage(): [number, (p: number) => void] {
  const [params, setParams] = useSearchParams();
  const page = Math.max(1, Number.parseInt(params.get('page') ?? '1', 10) || 1);
  const set = (p: number) =>
    setParams((prev) => {
      const next = new URLSearchParams(prev);
      if (p > 1) next.set('page', String(p));
      else next.delete('page');
      return next;
    });
  return [page, set];
}
