import AxeBuilder from '@axe-core/playwright';
import { expect, test } from './support/test';
import type { Page } from './support/test';
import { addPet, signUp } from './support/app';
import { setAccountTheme } from './support/matrix';
import { settleAnimations } from './support/motion';

// Pinned to Match my device (SPEC-petcare-003 §5.11.1): the device is light, so these screens are checked in the light look at any hour.
test.beforeEach(async ({ context }) => {
  await context.addInitScript(() => {
    try {
      localStorage.setItem('petcare-theme', 'system');
    } catch {
      // No storage: the account's mode decides.
    }
  });
});
async function signUpPinned(page: Page, label: string) {
  await signUp(page, label);
  await setAccountTheme(page, 'system', 'light');
  // The helper ends on Settings; the tests start where sign-up leaves them.
  await page.goto('/');
  await expect(page.getByRole('navigation', { name: 'Main' })).toBeVisible();
}

// QA-09: no serious or critical WCAG 2.1 AA violations on the main screens.
async function expectAccessible(page: Page, screen: string) {
  // SPEC-petcare-003 5.12 "Settled before checks": axe never reads text mid-fade (an opacity under 1
  // lowers the contrast it computes), as `enter()` in support/matrix.ts does.
  await settleAnimations(page);
  const results = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
    .analyze();
  const blocking = results.violations.filter(
    (v) => v.impact === 'serious' || v.impact === 'critical',
  );
  const summary = blocking.map(
    (v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(' | ')}`,
  );
  expect(summary, `${screen} has serious or critical violations`).toEqual([]);
}

test('sign-in page', async ({ page }) => {
  await page.goto('/sign-in');
  await expect(page.getByRole('button', { name: 'Try the demo' })).toBeVisible();
  await expectAccessible(page, 'sign-in');
});

test('add pet, health, care, files, emergency, more and the log sheet', async ({ page }) => {
  await signUpPinned(page, 'a11y');
  await page.getByRole('link', { name: 'Add a pet' }).first().click();
  await expect(page.getByLabel('Name', { exact: true })).toBeVisible();
  await expectAccessible(page, 'add pet, step 1');
  await page.getByLabel('Name', { exact: true }).fill('Momo');
  await page.getByRole('button', { name: 'Continue' }).click();
  await expect(page.getByRole('heading', { name: 'A few details' })).toBeVisible();
  await expectAccessible(page, 'add pet, step 2');
  await page.getByRole('button', { name: 'Continue' }).click();
  await expect(page.getByRole('heading', { name: 'Reminders for Momo' })).toBeVisible();
  await expectAccessible(page, 'add pet, step 3');
  await page.getByRole('button', { name: 'Save pet' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Momo' })).toBeVisible();

  await expectAccessible(page, 'profile overview');
  await page.getByRole('tab', { name: 'Health' }).click();
  await page.getByRole('button', { name: 'Add a vaccination' }).click();
  await page.getByLabel('Vaccine', { exact: true }).fill('Rabies');
  await page.getByLabel('Given on').fill('2024-03-01');
  await page.getByRole('button', { name: 'Add vaccination' }).click();
  await expect(page.getByRole('listitem').filter({ hasText: 'Rabies' })).toBeVisible();
  await expectAccessible(page, 'vaccinations');

  await page.getByRole('tab', { name: 'Care' }).click();
  await expect(page.getByRole('heading', { level: 2, name: 'Reminders' })).toBeVisible();
  await expectAccessible(page, 'care tab');
  await page.getByRole('button', { name: /^Add a reminder for/ }).click();
  await expect(page.getByRole('dialog', { name: 'New reminder' })).toBeVisible();
  await expectAccessible(page, 'new reminder sheet');
  await page
    .getByRole('dialog', { name: 'New reminder' })
    .getByRole('button', { name: 'Close' })
    .click();

  await page.getByRole('tab', { name: 'Files' }).click();
  await expect(page.getByTestId('drop-zone')).toBeVisible();
  await expectAccessible(page, 'files');

  await page.getByRole('link', { name: 'Home', exact: true }).first().click();
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  await expectAccessible(page, 'home');

  await page.getByRole('link', { name: 'Emergency', exact: true }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Emergency card' })).toBeVisible();
  await expectAccessible(page, 'emergency');

  await page.getByTestId('log-open').click();
  await expect(page.getByRole('dialog')).toBeVisible();
  await expectAccessible(page, 'log sheet');
});

test('demo banner and the demo Home page', async ({ page }) => {
  await page.goto('/sign-in');
  await page.getByRole('button', { name: 'Try the demo' }).click();
  await expect(page.getByRole('region', { name: 'Demo mode' })).toBeVisible();
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  await expectAccessible(page, 'demo');
});

test('settings', async ({ page }) => {
  await signUpPinned(page, 'a11y-settings');
  await addPet(page, 'Momo');
  await page.getByRole('link', { name: 'Settings' }).first().click();
  await expect(page.getByRole('heading', { level: 1, name: 'Settings' })).toBeVisible();
  await expectAccessible(page, 'settings');
});

test('expenses, household and contacts', async ({ page }) => {
  await signUpPinned(page, 'a11y-people');
  for (const [link, heading] of [
    ['Expenses', 'Expenses'],
    ['Household', 'Household'],
  ]) {
    await page.getByRole('link', { name: link, exact: true }).first().click();
    await expect(page.getByRole('heading', { level: 1, name: heading })).toBeVisible();
    await expectAccessible(page, heading.toLowerCase());
  }
  await page.goto('/contacts');
  await expect(page.getByRole('heading', { level: 1, name: 'Contacts' })).toBeVisible();
  await expectAccessible(page, 'contacts');
});
