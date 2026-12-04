import { defineConfig, devices } from '@playwright/test';
import { baseUrl } from './support/env';

/**
 * Browser tests against a running stack (`./flaghub up`), through the WAF like a real user.
 * FLAGHUB_URL overrides the target; PW_CHANNEL=chrome uses the installed Google Chrome.
 */
export default defineConfig({
  testDir: './specs',
  timeout: 60_000,
  expect: { timeout: 10_000 },
  fullyParallel: false,
  // One worker: the stack's per-IP credential limit (10/min) is shared by every test.
  workers: 1,
  retries: process.env.CI ? 1 : 0,
  forbidOnly: !!process.env.CI,
  reporter: process.env.CI ? [['github'], ['html', { open: 'never' }]] : 'list',
  use: {
    baseURL: baseUrl(),
    ignoreHTTPSErrors: true,
    channel: process.env.PW_CHANNEL || undefined,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  projects: [
    {
      name: 'desktop',
      use: { ...devices['Desktop Chrome'], channel: process.env.PW_CHANNEL || undefined },
      testIgnore: /responsive\.spec\.ts/,
    },
    {
      name: 'mobile',
      use: { ...devices['Pixel 7'], channel: process.env.PW_CHANNEL || undefined },
      testMatch: /responsive\.spec\.ts/,
    },
  ],
});
