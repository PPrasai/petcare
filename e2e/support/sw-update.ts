import { expect } from '@playwright/test';
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { Page } from '@playwright/test';

// DIS-petcare-015, QA-54: a new service worker without a new deploy. Used by e2e/pwa.spec.ts and by
// the screen state `S-10 update ready`. It needs the production preview: the worker registers only
// in production builds.

/** Waits until a service worker controls the page (it claims clients once it is active). */
export async function workerControls(page: Page): Promise<void> {
  await page.evaluate(() => navigator.serviceWorker.ready.then(() => undefined));
  await expect
    .poll(() => page.evaluate(() => navigator.serviceWorker.controller !== null))
    .toBe(true);
}

const workerFile = fileURLToPath(new URL('../../apps/web/dist/sw.js', import.meta.url));
const MARKER = '\n// changed by the e2e run\n';

/**
 * Puts the built worker back as it was by stripping the marker line. It reads the file, so it works
 * from any worker process and after an interrupted run.
 */
export function restoreWorker(): void {
  const content = readFileSync(workerFile, 'utf8');
  if (content.endsWith(MARKER)) writeFileSync(workerFile, content.slice(0, -MARKER.length));
}

/**
 * Makes `/sw.js` serve the same worker with one comment line appended. A byte change makes the
 * browser install a new worker; under `registerType: 'prompt'` it then waits for the user's Reload.
 *
 * SPEC-petcare-003 5.7.8 names `page.route('**\/sw.js')` for this, but Playwright does not route the
 * browser's own update fetch of a worker script (checked on 1.64: the handler never runs, also with
 * PW_EXPERIMENTAL_SERVICE_WORKER_NETWORK_EVENTS=1). The preview server reads the built file on every
 * request, so the file is changed instead and put back when the page's context closes.
 */
export function serveChangedWorker(page: Page): void {
  restoreWorker();
  writeFileSync(workerFile, `${readFileSync(workerFile, 'utf8')}${MARKER}`);
  page.context().once('close', restoreWorker);
}

/** Hides the page and shows it again, which is when the app looks for a new worker. */
export async function revisit(page: Page): Promise<void> {
  await page.evaluate(() => {
    const setState = (state: 'hidden' | 'visible') => {
      Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => state });
      document.dispatchEvent(new Event('visibilitychange'));
    };
    setState('hidden');
    setState('visible');
  });
}

/** Puts the page in the "A new version is ready" state and waits for the banner. */
export async function offerUpdate(page: Page): Promise<void> {
  await workerControls(page);
  serveChangedWorker(page);
  await expect(async () => {
    await revisit(page);
    await expect(page.getByRole('button', { name: 'Reload' })).toBeVisible({ timeout: 2000 });
  }).toPass({ timeout: 30_000 });
}
