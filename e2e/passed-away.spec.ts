import { expect, test } from './support/test';
import { addPet, addReminder, signUp, waitSynced } from './support/app';
import { segment } from './support/controls';

// QA-57 (c), DIS-petcare-016 (G3): a lost pet with a link and a reminder is archived as passed
// away with the revoke box checked, then restored. chromium and webkit. Locators are scoped by
// data-area where a name appears in more than one card.

test('a pet that passed away: Remembered, the look, no due items, lost off, link off; then restore', async ({
  page,
  browser,
  baseURL,
}) => {
  await signUp(page, 'passed');
  await addPet(page, 'Momo');

  // A reminder due today.
  await page.getByRole('tab', { name: 'Care' }).click();
  await addReminder(page, { title: 'Brush Momo', repeat: 'Daily', time: '23:59' });
  await expect(page.locator('[data-area="reminders"]').getByText('Brush Momo')).toBeVisible();

  // A card with a link, in lost mode.
  await page.getByRole('link', { name: 'Emergency card' }).click();
  await page.getByRole('button', { name: 'Set up card' }).click();
  await page.getByLabel('My phone number', { exact: true }).check();
  await page.getByLabel('Phone number to show').fill('+1 555 0100');
  await page.getByRole('button', { name: 'Save card' }).click();
  await expect(page.locator('.toast').filter({ hasText: 'Saved.' })).toBeVisible();
  await waitSynced(page);
  await page.getByRole('button', { name: 'Create link' }).click();
  const tagPath = new URL((await page.getByTestId('emergency-link').textContent()) ?? '').pathname;
  await page.getByRole('button', { name: 'Mark Momo as lost' }).click();
  await page.getByLabel('Message for a finder').fill('Please call me');
  await page.getByRole('button', { name: 'Mark as lost', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Turn off lost mode' })).toBeVisible();
  await waitSynced(page);

  // The reminder is on Home's Today panel before.
  await page.goto('/');
  await expect(
    page.getByTestId('today-row').filter({ hasText: 'Brush Momo' }).first(),
  ).toBeVisible();

  // Archive as passed away, the revoke box left checked.
  await page.getByTestId('pet-row').filter({ hasText: 'Momo' }).click();
  await page.getByRole('button', { name: 'Archive pet' }).click();
  const dialog = page.getByRole('dialog', { name: 'Archive Momo?' });
  await segment(page, 'Reason', 'Passed away');
  await expect(dialog.getByLabel('Date')).toHaveValue(/^\d{4}-\d{2}-\d{2}$/);
  await expect(dialog.getByText('Lost mode will be turned off.')).toBeVisible();
  const revoke = dialog.getByLabel('Also turn off the tag link. Its messages are deleted.');
  await expect(revoke).toBeChecked();
  await dialog.getByRole('button', { name: 'Archive', exact: true }).click();
  await expect(dialog).toBeHidden();
  await waitSynced(page);

  // The profile: banner with the date, the halo and the label beside the name.
  await expect(page.getByText(/^Momo passed away on .+ Every record is kept\./)).toBeVisible();
  const header = page.locator('.ph');
  await expect(header.locator('.avwrap.passed .halo')).toHaveCount(1);
  await expect(header.locator('.hrow .passed-label')).toHaveText('Passed away');

  // Home: Momo is in Remembered with the look, and its reminder is gone from Today.
  await page.goto('/');
  const remembered = page.locator('details.disc').filter({ hasText: 'Remembered' });
  await expect(remembered).toBeVisible();
  if (!(await remembered.evaluate((el) => el.hasAttribute('open')))) {
    await remembered.locator('summary').click();
  }
  const row = remembered.getByRole('link').filter({ hasText: 'Momo' });
  await expect(row.locator('.avwrap.passed .halo')).toHaveCount(1);
  await expect(row.locator('.passed-label')).toHaveText('Passed away');
  await expect(page.getByTestId('today-row').filter({ hasText: 'Brush Momo' })).toHaveCount(0);

  // The profile's Today shows nothing due, but the reminder's row stays in Care.
  await row.click();
  await page.getByRole('tab', { name: 'Care' }).click();
  await expect(page.locator('[data-area="reminders"]').getByText('Brush Momo')).toBeVisible();
  await expect(page.locator('[data-area="today"]').getByText('Brush Momo')).toHaveCount(0);

  // The emergency card is reachable from the banner; lost mode is off and cannot be turned on
  // again, and no link can be made (SPEC-petcare-003 5.9.5, P1-5).
  await page.getByRole('tab', { name: 'Overview' }).click();
  await page.getByRole('link', { name: 'Emergency card' }).first().click();
  await expect(page.getByText('Momo has no tag link.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Mark Momo as lost' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Create link' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Turn off lost mode' })).toHaveCount(0);

  // The old tag URL shows Gone.
  const finder = await browser.newContext(baseURL ? { baseURL } : {});
  try {
    const gone = await finder.newPage();
    await gone.goto(tagPath);
    await expect(gone.getByText('This link is no longer active.')).toBeVisible();
  } finally {
    await finder.close();
  }

  // Restore: Momo is back on Home without the look.
  await page.goto('/');
  const again = page.locator('details.disc').filter({ hasText: 'Remembered' });
  if (!(await again.evaluate((el) => el.hasAttribute('open')))) {
    await again.locator('summary').click();
  }
  await again.getByRole('link').filter({ hasText: 'Momo' }).click();
  await page.getByRole('button', { name: 'Restore pet' }).click();
  await expect(page.locator('.toast').filter({ hasText: 'Momo is back on Home' })).toBeVisible();
  // The write is local first: wait for the banner to go, then for the sync, before leaving.
  await expect(page.getByText(/Momo passed away/)).toHaveCount(0);
  await waitSynced(page);
  await page.goto('/');
  const back = page.getByTestId('pet-row').filter({ hasText: 'Momo' });
  await expect(back).toBeVisible();
  await expect(back.locator('.passed, .halo')).toHaveCount(0);
  await expect(page.locator('details.disc').filter({ hasText: 'Remembered' })).toHaveCount(0);
});
