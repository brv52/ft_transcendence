import { expect, type Page, test } from '../support/fixtures';
import { login } from '../support/auth';
import { goClient } from '../support/console';
import { ROUTES } from '../support/routes';

// P7.14: every route fits a phone screen (Pixel 7 emulation) without horizontal scrolling.
async function overflow(page: Page) {
  return page.evaluate(() => {
    const w = document.documentElement.clientWidth;
    const wide = [...document.querySelectorAll<HTMLElement>('body *')]
      .filter((el) => {
        const r = el.getBoundingClientRect();
        if (r.width === 0 || r.right <= w + 1) return false;
        // Content inside a horizontal scroller (tables) is fine.
        for (let p = el.parentElement; p; p = p.parentElement) {
          const o = getComputedStyle(p).overflowX;
          if (o === 'auto' || o === 'scroll' || o === 'hidden') return false;
        }
        return true;
      })
      .slice(0, 3)
      .map((el) => `${el.tagName.toLowerCase()}.${el.className}`.slice(0, 120));
    return { scroll: document.documentElement.scrollWidth - w, wide };
  });
}

async function sweep(page: Page, paths: readonly string[], client: boolean) {
  const bad: string[] = [];
  for (const path of paths) {
    if (client) await goClient(page, path);
    else {
      await page.goto(path);
      await page.waitForLoadState('networkidle');
    }
    const o = await overflow(page);
    if (o.scroll > 0 || o.wide.length) bad.push(`${path}: +${o.scroll}px ${o.wide.join(' | ')}`);
  }
  return bad;
}

test('guest pages fit the viewport', async ({ page }) => {
  expect(await sweep(page, ROUTES.guest, false)).toEqual([]);
});

test('player pages fit the viewport and the menu opens', async ({ page }) => {
  await login(page, 'player');
  expect(await sweep(page, ROUTES.player, true)).toEqual([]);
  await page.getByRole('button', { name: 'Open menu' }).click();
  await expect(page.getByRole('dialog').getByRole('link', { name: 'Scoreboard' })).toBeVisible();
});

test('admin pages fit the viewport', async ({ page }) => {
  await login(page, 'admin');
  expect(await sweep(page, ROUTES.admin, true)).toEqual([]);
});
