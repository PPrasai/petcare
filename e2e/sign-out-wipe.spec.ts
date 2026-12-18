import { expect, test } from './support/test';
import type { Page } from './support/test';
import { addPet, signUp, userId, waitSynced } from './support/app';
import { healthWithContacts, leaveStoredStack, storedStacks } from './support/controls';

// QA-22: sign-out removes the user's local data; the next user on the browser sees none of it.
const databases = (page: Page) =>
  page.evaluate(async () => (await indexedDB.databases()).map((d) => d.name));

test('sign-out wipes the local database and file cache', async ({ page }) => {
  // DEF-043: no uncaught exception across sign-up, Settings, sign-out and the next sign-up.
  const pageErrors: string[] = [];
  // DEF-085: a stack-less page error has stack ''; fall back to its name and message.
  page.on('pageerror', (e) => pageErrors.push(e.stack || `${e.name}: ${e.message}`));
  await signUp(page, 'wipea');
  const a = await userId(page);
  await addPet(page, 'SecretPet');
  await waitSynced(page);
  await page.evaluate(async (id) => {
    const cache = await caches.open(`petcare-files-${id}`);
    await cache.put('/api/files/x', new Response('private'));
  }, a);
  expect(await databases(page)).toContain(`petcare-u-${a}`);

  await page.getByRole('link', { name: 'Settings', exact: true }).click();
  await page.getByRole('button', { name: 'Sign out' }).click();
  await expect(page).toHaveURL(/sign-in/);
  expect(await databases(page)).not.toContain(`petcare-u-${a}`);
  const cacheNames = await page.evaluate(() => caches.keys());
  expect(cacheNames.filter((n) => n.startsWith('petcare-files-'))).toEqual([]);
  expect(await page.evaluate(() => localStorage.getItem('petcare-last-session'))).toBeNull();

  await signUp(page, 'wipeb');
  await page.getByRole('link', { name: 'Home', exact: true }).first().click();
  await expect(page.getByText(/^Add your first pet/)).toBeVisible();
  await expect(page.getByText('SecretPet')).toHaveCount(0);
  expect(await databases(page)).not.toContain(`petcare-u-${a}`);
  expect(pageErrors).toEqual([]);
});

// SPEC-petcare-003 5.10.3 S2-9 (e2e half), SPEC-petcare-004 5.7.5 (Persistence: the sign-out wipe removes the key).
test('S2-9: sign-out leaves no stored form stack', async ({ page }) => {
  const email = await healthWithContacts(page, 'wipe-stack', ['Dr. Rai']);
  await leaveStoredStack(page);
  expect(Object.keys(await storedStacks(page)).length, 'a dirty stack is stored').toBe(1);

  // A page load on Settings (the open forms are modal, so the page behind them cannot be used): the stored stack
  // is now offered as pending, and sign-out must remove it.
  await page.goto('/settings');
  await page.getByRole('button', { name: 'Sign out' }).click();
  await expect(page).toHaveURL(/sign-in/);
  expect(await storedStacks(page)).toEqual({});

  // The next sign-in (same user) shows no unsaved-form notice.
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password', { exact: true }).fill('correct-horse-battery');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByRole('navigation', { name: 'Main' })).toBeVisible();
  await expect(page.getByText('You have an unsaved form.')).toHaveCount(0);
  expect(await storedStacks(page)).toEqual({});
});
