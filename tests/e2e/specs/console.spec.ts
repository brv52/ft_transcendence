import { expect, test } from '../support/fixtures';
import { login } from '../support/auth';
import { goClient, watchConsole } from '../support/console';
import { ROUTES } from '../support/routes';

// P9.3: no console error, warning or uncaught exception on any route.
test.describe('console stays clean', () => {
  test('guest routes (full page loads)', async ({ page }) => {
    const problems = watchConsole(page);
    for (const path of ROUTES.guest) {
      await page.goto(path);
      await page.waitForLoadState('networkidle');
      await expect(page.locator('main')).toBeVisible();
    }
    expect(problems).toEqual([]);
  });

  test('player routes', async ({ page }) => {
    const problems = watchConsole(page);
    await login(page, 'player');
    // /login and /register redirect signed-in users, so they are covered by the guest sweep.
    const shared = ROUTES.guest.filter((p) => p !== '/login' && p !== '/register');
    for (const path of [...ROUTES.player, ...shared]) await goClient(page, path);
    expect(problems).toEqual([]);
  });

  test('admin and author routes', async ({ page }) => {
    const problems = watchConsole(page);
    await login(page, 'admin');
    for (const path of ROUTES.admin) await goClient(page, path);
    expect(problems).toEqual([]);
  });
});
