import {
  type BrowserContext,
  type Locator,
  type Page,
  test as base,
  type TestInfo,
} from '@playwright/test';

/** Login and register share the API's per-IP credential limit (10/min). */
const CREDENTIAL_ENDPOINTS = /^\/api\/v1\/auth\/(login|register)$/;
const MAX_WAITS = 2;

/**
 * A full suite (plus CI retries) submits credentials more than ten times a minute from one IP.
 * Instead of failing on the limiter, wait out `Retry-After` and replay the request, then hand
 * the browser the final answer: the app never sees the 429, so the register → login chain and
 * the console stay as they would for a real user. The limiter itself stays on (API e2e tests it).
 */
export async function waitOutCredentialLimit(context: BrowserContext, info: TestInfo) {
  await context.route(
    (url) => CREDENTIAL_ENDPOINTS.test(url.pathname),
    async (route) => {
      let res = await route.fetch();
      for (let i = 0; res.status() === 429 && i < MAX_WAITS; i++) {
        const wait = Number(res.headers()['retry-after']) || 60;
        info.setTimeout(info.timeout + (wait + 5) * 1000);
        info.annotations.push({
          type: 'rate-limited',
          description: `${new URL(route.request().url()).pathname}: waited ${wait}s`,
        });
        await new Promise((resolve) => setTimeout(resolve, wait * 1000 + 500));
        res = await route.fetch();
      }
      await route.fulfill({ response: res });
    },
  );
}

/**
 * Clicks a login or register submit button and waits for the login that ends both flows. No
 * timeout of its own: a rate-limited login is held back for up to a minute by the route above,
 * which also extends the test timeout accordingly.
 */
export async function submitCredentials(page: Page, submit: Locator) {
  const loggedIn = page.waitForResponse(
    (r) => new URL(r.url()).pathname === '/api/v1/auth/login' && r.request().method() === 'POST',
    { timeout: 0 },
  );
  await submit.click();
  await loggedIn;
}

/** `test` with the credential-limit handling on the default context; extra contexts call it. */
export const test = base.extend<{ credentialLimit: void }>({
  credentialLimit: [
    async ({ context }, use, info) => {
      await waitOutCredentialLimit(context, info);
      await use();
    },
    { auto: true },
  ],
});

export { expect, request } from '@playwright/test';
export type { Page };
