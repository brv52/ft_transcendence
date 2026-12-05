import { expect, submitCredentials, test } from '../support/fixtures';
import { goClient, watchConsole } from '../support/console';

/**
 * P10.9 / P11.5: the lab UI (multi-flag progress, topology) and the web terminal, end to end through
 * the WAF. A fresh player registers, opens the three-flag lab, launches the team attackbox and opens
 * its terminal — the ttyd page is served by the gateway and framed by FlagHub. No exploitation here:
 * the solvability checker (server-side) proves the challenges are beatable.
 */
test('lab UI, attackbox and web terminal', async ({ page }) => {
  test.setTimeout(180_000);
  const id = Date.now().toString(36);
  const problems = watchConsole(page);

  await test.step('register and create a team', async () => {
    await page.goto('/register');
    await page.getByLabel('Email').fill(`abx${id}@e2e.test`);
    await page.getByLabel('Username').fill(`abx${id}`);
    await page.getByLabel('Password', { exact: true }).fill('Correct-Horse-42!');
    await page.locator('#acceptTerms').click();
    await submitCredentials(page, page.getByRole('button', { name: 'Create account' }));
    await expect(page).toHaveURL(/\/team$/);
    const form = page.getByRole('form', { name: 'Create a team' });
    await form.getByLabel('Team name').fill(`Breachers ${id}`);
    await form.getByRole('button', { name: 'Create team' }).click();
    await expect(page.getByRole('heading', { name: `Breachers ${id}` })).toBeVisible();
  });

  const dialog = page.getByRole('dialog');

  await test.step('the lab shows per-flag progress and its topology', async () => {
    await page.goto('/challenges/lab-corp-breach');
    const flags = dialog.getByRole('region', { name: 'Flags' });
    await expect(flags.getByText('0 / 3 captured')).toBeVisible();
    for (const label of ['Foothold', 'Database', 'Admin root'])
      await expect(flags.getByText(label)).toBeVisible();

    const topo = dialog.getByRole('group', { name: 'Lab topology' });
    const reachable = topo.getByRole('group', { name: 'Reachable from your attackbox' });
    const internal = topo.getByRole('group', { name: 'Internal' });
    await expect(reachable.getByText(/web/)).toBeVisible();
    await expect(internal.getByText('db', { exact: true })).toBeVisible();
    await expect(internal.getByText('admin', { exact: true })).toBeVisible();
  });

  await test.step('launch the attackbox and open its terminal', async () => {
    const panel = dialog.getByRole('region', { name: 'Attackbox' });
    await panel.getByRole('button', { name: /launch attackbox/i }).click();
    // The orchestrator pulls/starts the box; the terminal button appears once it is RUNNING.
    await expect(panel.getByRole('button', { name: /open terminal/i })).toBeVisible({
      timeout: 120_000,
    });
    await panel.getByRole('button', { name: /open terminal/i }).click();
    await expect(page).toHaveURL(/\/terminal$/);

    // The page frames the gateway's ttyd page (same origin, single-use ticket in the URL).
    const frame = page.frameLocator('iframe[title="Attackbox terminal"]');
    await expect(frame.locator('body')).toBeVisible({ timeout: 30_000 });
  });

  await test.step('stop the attackbox', async () => {
    // Client-side: a full reload needs a session refresh, and the attackbox's new Docker network
    // can make Chromium (on the same host) abort it with ERR_NETWORK_CHANGED.
    await goClient(page, '/challenges/lab-corp-breach');
    const panel = dialog.getByRole('region', { name: 'Attackbox' });
    await panel.getByRole('button', { name: /stop/i }).click();
    await page.getByRole('alertdialog').getByRole('button', { name: 'Stop' }).click();
    await expect(panel.getByRole('button', { name: /launch attackbox/i })).toBeVisible({
      timeout: 30_000,
    });
  });

  expect(problems).toEqual([]);
});
