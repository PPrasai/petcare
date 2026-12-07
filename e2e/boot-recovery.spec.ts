import { expect, test } from './support/test';
import { addPet, addReminder, signUp } from './support/app';
import { workerControls } from './support/sw-update';
import type { Page } from './support/test';

// DEF-030: a navigation right after a write must always boot the app. The entry module came back
// "failed" through the service worker and the page stayed blank.
test('every load right after a write boots the app', async ({ page, context }) => {
  test.setTimeout(240_000);
  const failed: string[] = [];
  const workerLog: string[] = [];
  page.on('requestfailed', (r) =>
    failed.push(`${r.url().replace(/^https?:\/\/[^/]+/, '')} ${r.failure()?.errorText}`),
  );
  context.on('serviceworker', (worker) => {
    worker.on('console', (m) => workerLog.push(`${m.type()}: ${m.text()}`));
  });

  await signUp(page, 'boot');
  await workerControls(page);
  await addPet(page, 'Momo');
  await page.getByRole('tab', { name: 'Care' }).click();

  const bootsTo = async (p: Page) =>
    expect(p.getByTestId('pet-row').filter({ hasText: 'Momo' })).toBeVisible({ timeout: 8000 });

  for (let i = 0; i < 20; i += 1) {
    await addReminder(page, { title: `Walk ${i}`, repeat: 'Daily', time: '18:00' });
    // No wait: the push of the write is still in flight.
    await page.goto('/');
    await bootsTo(page);
    await page.getByRole('link', { name: 'Momo' }).first().click();
    await page.getByRole('tab', { name: 'Care' }).click();
  }
  for (let i = 0; i < 10; i += 1) {
    await page.goto('/');
    await page.goto('/emergency');
    await page.goto('/');
    await bootsTo(page);
  }
  console.log('requestfailed:', JSON.stringify(failed));
  console.log('worker console:', JSON.stringify(workerLog));
});
