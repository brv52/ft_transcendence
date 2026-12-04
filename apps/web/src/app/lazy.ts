import { type ComponentType, lazy } from 'react';

/** React.lazy for named exports: route-level code splitting keeps the landing/login bundle small. */
export function lazyNamed<M extends Record<string, unknown>, K extends keyof M>(
  load: () => Promise<M>,
  name: K,
) {
  return lazy(async () => ({ default: (await load())[name] as ComponentType }));
}
