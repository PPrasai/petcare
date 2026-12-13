import { expect, test } from './support/test';
import type { Browser, Page } from './support/test';
import { appBaseURL } from './support/base-url';

// DEF-030: a cancelled load of the entry script used to leave the page blank for good. The boot guard in
// index.html reloads once, then shows a message with a way out. Each test is a first visit in a new context
// with no service worker, and a route that aborts the entry request exactly as Chromium's own cancel does.
const ENTRY = /\/assets\/index-[\w-]+\.js$/;

// A page load can request the entry more than once: the classic theme-boot.js tag before it (PR 3 T2) blocks the
// parser, so the preload scanner fetches the entry first, and the parser fetches it again when that fetch fails
// (DEF-063). The tests therefore count document loads, and fail every entry request of the loads they fail.
function countLoads(page: Page) {
  const loads = { count: 0, entries: [] as number[] };
  page.on('request', (request) => {
    if (request.isNavigationRequest() && request.frame() === page.mainFrame()) {
      loads.count += 1;
      loads.entries.push(0);
    }
  });
  return loads;
}

async function firstVisit(browser: Browser) {
  const context = await browser.newContext({
    baseURL: appBaseURL(),
    serviceWorkers: 'block',
  });
  return { context, page: await context.newPage() };
}

test('a cancelled entry load reloads once and the app boots (DEF-030)', async ({ browser }) => {
  const { context, page } = await firstVisit(browser);
  const loads = countLoads(page);
  await page.route(ENTRY, async (route) => {
    loads.entries[loads.count - 1] = (loads.entries[loads.count - 1] ?? 0) + 1;
    if (loads.count === 1) await route.abort('aborted');
    else await route.continue();
  });
  await page.goto('/sign-in');
  await expect(page.getByRole('heading', { level: 1, name: 'Sign in' })).toBeVisible();
  // The first load's entry never arrived, so the app can only have booted on the guard's one reload.
  expect(loads.count).toBe(2);
  expect(loads.entries[0]).toBeGreaterThanOrEqual(1);
  expect(loads.entries[1]).toBeGreaterThanOrEqual(1);
  await context.close();
});

test('an entry that keeps failing shows a way out, with no reload loop (DEF-030)', async ({
  browser,
}) => {
  const { context, page } = await firstVisit(browser);
  const loads = countLoads(page);
  await page.route(ENTRY, async (route) => {
    loads.entries[loads.count - 1] = (loads.entries[loads.count - 1] ?? 0) + 1;
    await route.abort('aborted');
  });
  await page.goto('/sign-in');
  await expect(page.getByRole('heading', { name: 'PetCare could not load' })).toBeVisible();
  const tryAgain = page.getByRole('button', { name: 'Try again' });
  await expect(tryAgain).toBeVisible();
  // One reload, then the message: two document loads, each of which asked for the entry.
  expect(loads.count).toBe(2);
  expect(loads.entries.every((n) => n >= 1)).toBe(true);

  await page.unroute(ENTRY);
  await tryAgain.click();
  await expect(page.getByRole('heading', { level: 1, name: 'Sign in' })).toBeVisible();
  await context.close();
});
