import type { ConsoleMessage, Page } from '@playwright/test';

/** Collects console errors/warnings and uncaught exceptions for the lifetime of a page. */
export function watchConsole(page: Page) {
  const problems: string[] = [];
  page.on('console', (m: ConsoleMessage) => {
    if (m.type() === 'error' || m.type() === 'warning')
      problems.push(`${m.type()}: ${m.text()} (${m.location().url})`);
  });
  page.on('pageerror', (e) => problems.push(`uncaught: ${e.message}`));
  return problems;
}

/**
 * Client-side navigation (no full reload): keeps the in-memory session, so a long route sweep
 * does not spend the refresh-token rate limit.
 */
export async function goClient(page: Page, path: string) {
  await page.evaluate((p) => {
    window.history.pushState({}, '', p);
    window.dispatchEvent(new PopStateEvent('popstate'));
  }, path);
  // pushState fires no load event, so wait on the location itself.
  await page.waitForFunction((p) => location.pathname + location.search === p, path);
  await page.waitForLoadState('networkidle');
}
