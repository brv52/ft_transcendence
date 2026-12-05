import { expect, submitCredentials, test, waitOutCredentialLimit } from '../support/fixtures';
import { login } from '../support/auth';
import { goClient, watchConsole } from '../support/console';

/**
 * P10.9 / P11.8 / admin attackboxes, end to end through the WAF:
 * - an admin authors a two-flag challenge in the GUI (flags + deployment editors) and publishes it;
 * - a fresh player captures `flag` then `root`: "1 / 2 captured", then the "Full pwn" toast;
 * - the admin runs the Lighthouse and Corp Breach solvability checks through the real pipeline (API → BullMQ →
 *   orchestrator → attackbox runs `solve.py` against a throwaway deployment) and both pass;
 * - the player's attackbox shows up on Admin → Attackboxes and the admin stops it.
 */
test('author a multi-flag challenge, full pwn, run a check, kill an attackbox', async ({
  page,
  browser,
}) => {
  test.setTimeout(420_000);
  const id = Date.now().toString(36);
  const title = `PW Twin Flags ${id}`;
  const userFlag = `FLAG{pw_user_${id}}`;
  const rootFlag = `FLAG{pw_root_${id}}`;
  const team = `Pwners ${id}`;
  const adminProblems = watchConsole(page);

  await login(page, 'admin');

  let editUrl = '';
  await test.step('admin creates a draft with a static flag', async () => {
    await goClient(page, '/author/challenges/new');
    const form = page.getByRole('form', { name: 'Challenge editor' });
    await form.getByLabel('Title').fill(title);
    await form.getByLabel('Title').blur();
    await form.getByLabel('Category').selectOption({ index: 1 });
    await form.getByLabel('Description').fill('Two static flags, authored by the browser suite.');
    await form.getByLabel('Flag type').selectOption('STATIC');
    await form.getByLabel('Flag', { exact: true }).fill(userFlag);
    await form.getByRole('button', { name: 'Create draft' }).click();
    await expect(page).toHaveURL(/\/author\/challenges\/[0-9a-f-]{36}$/);
    editUrl = new URL(page.url()).pathname;
  });

  await test.step('the flags editor adds a root flag', async () => {
    const flags = page.getByRole('region', { name: 'Flags' });
    await expect(flags.getByRole('heading', { name: 'Flags (1)' })).toBeVisible();
    const add = flags.getByRole('form', { name: 'Add flag' });
    await add.getByLabel('Name').fill('root');
    await add.getByLabel('Label').fill('Root');
    await add.getByLabel('Type').selectOption('STATIC');
    await add.getByLabel('Flag value').fill(rootFlag);
    await add.getByLabel('Scoring').selectOption('STATIC');
    await add.getByLabel('Initial').fill('200');
    await add.getByRole('button', { name: 'Add flag' }).click();
    await expect(flags.getByRole('heading', { name: 'Flags (2)' })).toBeVisible();
    await expect(
      flags.getByRole('list', { name: 'Flags' }).getByText('root', { exact: true }),
    ).toBeVisible();
  });

  await test.step('the deployment editor saves (no instance) and the admin publishes', async () => {
    const deploy = page.getByRole('region', { name: 'Deployment' });
    await deploy.getByLabel('deploy (JSON)').fill('{ "kind": "none" }');
    await deploy.getByRole('button', { name: 'Save deployment' }).click();
    await expect(page.getByText('Deployment saved')).toBeVisible();
    await page.getByRole('button', { name: 'Publish' }).click();
    await expect(page.getByText(`${title}: published`)).toBeVisible();
  });

  const player = await browser.newContext();
  await waitOutCredentialLimit(player, test.info());
  const pp = await player.newPage();
  const playerProblems = watchConsole(pp);

  await test.step('a fresh player registers and creates a team', async () => {
    await pp.goto('/register');
    await pp.getByLabel('Email').fill(`mf${id}@e2e.test`);
    await pp.getByLabel('Username').fill(`mf${id}`);
    await pp.getByLabel('Password', { exact: true }).fill('Correct-Horse-42!');
    await pp.locator('#acceptTerms').click();
    await submitCredentials(pp, pp.getByRole('button', { name: 'Create account' }));
    await expect(pp).toHaveURL(/\/team$/);
    const form = pp.getByRole('form', { name: 'Create a team' });
    await form.getByLabel('Team name').fill(team);
    await form.getByRole('button', { name: 'Create team' }).click();
    await expect(pp.getByRole('heading', { name: team })).toBeVisible();
  });

  await test.step('user flag then root flag: 1 / 2, then full pwn', async () => {
    await goClient(pp, '/challenges');
    await pp.getByText(title).click();
    const dialog = pp.getByRole('dialog');
    const flags = dialog.getByRole('region', { name: 'Flags' });
    await expect(flags.getByText('0 / 2 captured')).toBeVisible();

    await dialog.getByRole('textbox', { name: 'Flag' }).fill(userFlag);
    await dialog.getByRole('button', { name: 'Submit' }).click();
    await expect(flags.getByText('1 / 2 captured')).toBeVisible();

    await dialog.getByRole('textbox', { name: 'Flag' }).fill(rootFlag);
    await dialog.getByRole('button', { name: 'Submit' }).click();
    await expect(pp.getByText('Full pwn — first team to capture every flag!')).toBeVisible();
    await expect(flags.getByText('2 / 2 captured')).toBeVisible();
  });

  await test.step('the player launches the Lighthouse attackbox', async () => {
    await goClient(pp, '/challenges/machine-lighthouse');
    const panel = pp.getByRole('dialog').getByRole('region', { name: 'Attackbox' });
    await panel.getByRole('button', { name: /launch attackbox/i }).click();
    await expect(panel.getByRole('button', { name: /open terminal/i })).toBeVisible({
      timeout: 120_000,
    });
  });

  await test.step('admin sees the box on Admin → Attackboxes and stops it', async () => {
    await goClient(page, '/admin/attackboxes');
    const stop = page
      .getByRole('list', { name: 'Attackboxes' })
      .getByRole('button', { name: `Stop attackbox for ${team}` });
    await expect(stop).toBeVisible();
    await stop.click();
    await expect(stop).toBeHidden({ timeout: 60_000 });
    // The player's panel follows over the socket.
    await expect(
      pp
        .getByRole('dialog')
        .getByRole('region', { name: 'Attackbox' })
        .getByRole('button', { name: /launch attackbox/i }),
    ).toBeVisible({ timeout: 60_000 });
  });

  /** Runs a challenge's solve.py through the real pipeline and waits for this run to pass. */
  const runCheck = async (challenge: string) => {
    await goClient(page, '/admin/challenges');
    await page.getByRole('link', { name: challenge, exact: true }).click();
    const checks = page.getByRole('region', { name: 'Solvability checks' });
    const runs = checks.getByRole('listitem');
    // Earlier runs stay listed (newest first): wait for this run's entry, not an old "Passed".
    await expect(checks.getByText(/No checks run yet|Passed|Failed|Error/).first()).toBeVisible();
    const before = await runs.count();
    await checks.getByRole('button', { name: 'Run check' }).click();
    const latest = runs.first();
    if (before < 5) await expect(runs).toHaveCount(before + 1);
    await expect(latest.getByText('Running')).toBeVisible();
    // A fresh deployment plus an attackbox running solve.py: allow a few minutes.
    await expect(latest.getByText('Passed')).toBeVisible({ timeout: 240_000 });
    await expect(latest.getByText('by admin')).toBeVisible();
  };

  await test.step('Lighthouse (machine): the solvability check passes through the real pipeline', () =>
    runCheck('Lighthouse'));
  await test.step('Corp Breach (lab, pivots by host name): the check passes too', () =>
    runCheck('Corp Breach'));

  await test.step('archive the test challenge so it leaves the board', async () => {
    await goClient(page, editUrl);
    await page.getByRole('button', { name: 'Archive' }).click();
    await expect(page.getByText(`${title}: archived`)).toBeVisible();
  });

  expect(adminProblems).toEqual([]);
  expect(playerProblems).toEqual([]);
  await player.close();
});
