import { expect, test } from './support/test';
import type { Browser } from './support/test';
import { appBaseURL } from './support/base-url';

// DEF-030: a cancelled load of the entry script used to leave the page blank for good. The boot guard in
// index.html reloads once, then shows a message with a way out. Each test is a first visit in a new context
// with no service worker, and a route that aborts the entry request exactly as Chromium's own cancel does.
const ENTRY = /\/assets\/index-[\w-]+\.js$/;

async function firstVisit(browser: Browser) {
  const context = await browser.newContext({
    baseURL: appBaseURL(),
    serviceWorkers: 'block',
  });
  return { context, page: await context.newPage() };
}

test('a cancelled entry load reloads once and the app boots (DEF-030)', async ({ browser }) => {
  const { context, page } = await firstVisit(browser);
  const calls: string[] = [];
  await page.route(ENTRY, async (route) => {
    if (calls.length === 0) {
      calls.push('aborted');
      await route.abort('aborted');
    } else {
      calls.push('continued');
      await route.continue();
    }
  });
  await page.goto('/sign-in');
  await expect(page.getByRole('heading', { level: 1, name: 'Sign in' })).toBeVisible();
  expect(calls).toEqual(['aborted', 'continued']);
  await context.close();
});

test('an entry that keeps failing shows a way out, with no reload loop (DEF-030)', async ({
  browser,
}) => {
  const { context, page } = await firstVisit(browser);
  let requests = 0;
  await page.route(ENTRY, async (route) => {
    requests += 1;
    await route.abort('aborted');
  });
  await page.goto('/sign-in');
  await expect(page.getByRole('heading', { name: 'PetCare could not load' })).toBeVisible();
  const tryAgain = page.getByRole('button', { name: 'Try again' });
  await expect(tryAgain).toBeVisible();
  expect(requests).toBe(2);

  await page.unroute(ENTRY);
  await tryAgain.click();
  await expect(page.getByRole('heading', { level: 1, name: 'Sign in' })).toBeVisible();
  await context.close();
});
