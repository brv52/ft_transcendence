import {
  expect,
  request,
  submitCredentials,
  test,
  waitOutCredentialLimit,
} from '../support/fixtures';
import { watchConsole } from '../support/console';

/**
 * P9.1: a new player registers, creates a team, starts their own instance of a web challenge,
 * exploits it for the team's dynamic flag, submits it, and a second browser watching the
 * scoreboard sees the team appear without reloading.
 */
test('register → team → instance → solve → live scoreboard', async ({ browser }) => {
  test.setTimeout(180_000);
  const id = Date.now().toString(36);
  const username = `pw${id}`;
  const team = `Playwright ${id}`;

  // Second browser: a guest watching the scoreboard.
  const watcher = await browser.newContext();
  const board = await watcher.newPage();
  await board.goto('/scoreboard');
  await expect(board.getByRole('heading', { name: 'Scoreboard' })).toBeVisible();
  await expect(board.getByText(team)).toHaveCount(0);

  const player = await browser.newContext();
  await waitOutCredentialLimit(player, test.info());
  const page = await player.newPage();
  const problems = watchConsole(page);

  await test.step('register', async () => {
    await page.goto('/register');
    await page.getByLabel('Email').fill(`${username}@e2e.test`);
    await page.getByLabel('Username').fill(username);
    await page.getByLabel('Password', { exact: true }).fill('Correct-Horse-42!');
    await page.locator('#acceptTerms').click();
    await submitCredentials(page, page.getByRole('button', { name: 'Create account' }));
    await expect(page).toHaveURL(/\/team$/);
  });

  await test.step('create a team', async () => {
    const form = page.getByRole('form', { name: 'Create a team' });
    await form.getByLabel('Team name').fill(team);
    await form.getByRole('button', { name: 'Create team' }).click();
    await expect(page.getByRole('heading', { name: team })).toBeVisible();
  });

  let url = '';
  await test.step('start an instance', async () => {
    await page.goto('/challenges/web-sqli-login');
    const dialog = page.getByRole('dialog');
    await dialog.getByRole('button', { name: 'Start instance' }).click();
    const open = dialog.getByRole('link', { name: 'Open instance' });
    await expect(open).toBeVisible({ timeout: 90_000 });
    url = (await open.getAttribute('href')) ?? '';
    expect(url).toMatch(/^http:\/\/[^/]+:\d+/);
  });

  let flag = '';
  await test.step('exploit the instance (SQL injection) for the team flag', async () => {
    const http = await request.newContext();
    await expect
      .poll(async () => (await http.get(url).catch(() => null))?.status(), { timeout: 30_000 })
      .toBe(200);
    const res = await http.post(`${url}/login`, {
      form: { username: "admin' --", password: 'x' },
    });
    flag = /FLAG\{[^}<]+\}/.exec(await res.text())?.[0] ?? '';
    await http.dispose();
    expect(flag).toMatch(/^FLAG\{/);
  });

  await test.step('submit the flag', async () => {
    const dialog = page.getByRole('dialog');
    await dialog.getByRole('textbox', { name: 'Flag' }).fill(flag);
    await dialog.getByRole('button', { name: 'Submit' }).click();
    await expect(page.getByText(/^(First blood!|Correct!) \+\d+/)).toBeVisible();
    await expect(dialog.getByText(/solved/i).first()).toBeVisible();
  });

  await test.step('the watcher sees the team on the scoreboard, live', async () => {
    await expect(board.getByRole('table').getByText(team)).toBeVisible({ timeout: 20_000 });
  });

  await test.step('stop the instance', async () => {
    const dialog = page.getByRole('dialog');
    await dialog.getByRole('button', { name: 'Stop' }).click();
    await page.getByRole('alertdialog').getByRole('button', { name: 'Stop' }).click();
    await expect(dialog.getByRole('button', { name: 'Start instance' })).toBeVisible({
      timeout: 30_000,
    });
  });

  expect(problems).toEqual([]);
  await player.close();
  await watcher.close();
});
