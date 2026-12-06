import { expect, test } from './support/test';
import { signUp } from './support/app';
import { revisit, serveChangedWorker, workerControls } from './support/sw-update';

// DEF-017, SPEC-petcare-003 5.7.6: the app opens while a new worker is already waiting (a phone
// bringing the app back, or a closed tab opened again). WebKit did not show the banner then, and
// Reload kept the old version. Runs in chromium and webkit.
test('a worker already waiting when the app opens: the banner shows, and Reload switches to it', async ({
  page,
}) => {
  await signUp(page, 'update-open');
  await workerControls(page);
  serveChangedWorker(page);
  await revisit(page);
  const banner = page.getByRole('status').filter({ hasText: 'A new version is ready.' });
  await expect(banner).toBeVisible();

  await page.reload();
  // The old worker still controls the page and the new one still waits: a reload does not switch.
  await expect
    .poll(() =>
      page.evaluate(() =>
        navigator.serviceWorker.getRegistration().then((r) => r?.waiting?.state ?? null),
      ),
    )
    .toBe('installed');
  await expect(banner).toBeVisible();

  let navigations = 0;
  page.on('framenavigated', (frame) => {
    if (frame === page.mainFrame()) navigations += 1;
  });
  await banner.getByRole('button', { name: 'Reload' }).click();
  await expect(banner).toBeHidden();
  await expect
    .poll(() =>
      page.evaluate(() =>
        navigator.serviceWorker
          .getRegistration()
          .then((r) => r?.waiting === null && r?.active !== null),
      ),
    )
    .toBe(true);
  await workerControls(page);
  expect(navigations).toBe(1);
  await expect(page.getByRole('navigation', { name: 'Main' })).toBeVisible();
});
