import { expect, type Page } from '@playwright/test';
import { ADMIN, DEMO } from './env';
import { submitCredentials } from './fixtures';

/**
 * Logs in through the UI. Each test logs in on its own: refresh tokens rotate on use, so a shared
 * storage state would trip reuse detection.
 */
export async function login(page: Page, who: 'admin' | 'player') {
  const { username, password } = who === 'admin' ? ADMIN() : DEMO;
  expect(password, 'ADMIN_PASSWORD missing: run ./flaghub first').not.toBe('');
  await page.goto('/login');
  await page.getByLabel('Username or email').fill(username);
  await page.getByLabel('Password').fill(password);
  await submitCredentials(page, page.getByRole('button', { name: 'Log in' }));
  await expect(page.getByRole('button', { name: 'Account menu' })).toBeVisible();
}
