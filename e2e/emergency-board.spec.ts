import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { addPet, signUp, waitSynced } from './support/app';

// QA-50 (c), DIS-petcare-013: the message board of an emergency link, end to end. The owner leaves
// a note, a finder (another browser context, no account) reads it and sends a message, the owner
// hides that message, and a new link after the pet is home clears the board.

const NOTE = 'Call us any time, she is shy';
const FINDER = 'I saw her near the bridge';

async function ownerWithLink(page: Page) {
  await signUp(page, 'emboard');
  await addPet(page, 'Momo');
  await page.getByRole('link', { name: 'Emergency card' }).click();
  await page.getByRole('button', { name: 'Set up card' }).click();
  await page.getByLabel('My phone number', { exact: true }).check();
  await page.getByLabel('Phone number to show').fill('+1 555 0100');
  await page.getByRole('button', { name: 'Save card' }).click();
  await expect(page.locator('.toast').filter({ hasText: 'Saved.' })).toBeVisible();
  await waitSynced(page);
  await page.getByRole('button', { name: 'Create link' }).click();
  const link = (await page.getByTestId('emergency-link').textContent()) ?? '';
  return new URL(link).pathname;
}

const box = async (page: Page, area: string) => {
  const b = await page.locator(`[data-area="${area}"]`).boundingBox();
  if (!b) throw new Error(`no ${area} panel`);
  return b;
};

test('the owner and a finder share a board, the owner hides a message, a new link clears it (QA-50 c)', async ({
  page,
  browser,
}) => {
  test.setTimeout(240_000);
  page.setDefaultTimeout(20_000);
  const path = await ownerWithLink(page);

  const context = await browser.newContext({
    baseURL: test.info().project.use.baseURL,
    viewport: { width: 1280, height: 720 },
  });
  try {
    context.setDefaultTimeout(20_000);
    const finder = await context.newPage();

    // No board yet: the page has no Messages card, and `help` spans both columns at 1280.
    await finder.goto(path);
    await expect(finder.getByRole('heading', { level: 1, name: 'Momo' })).toBeVisible();
    await expect(finder.getByRole('heading', { name: 'Messages' })).toHaveCount(0);
    await expect(finder.locator('meta[name="format-detection"]')).toHaveAttribute(
      'content',
      'telephone=no',
    );
    const found = await box(finder, 'found');
    const help = await box(finder, 'help');
    expect(Math.abs(help.x - found.x)).toBeLessThan(2);
    expect(help.width).toBeGreaterThan(found.width * 1.9);

    // The owner posts a note; the finder sees it, left of the form now.
    await page.getByLabel('Leave a message for finders').fill(NOTE);
    await page.getByRole('button', { name: 'Post', exact: true }).click();
    await expect(
      page.locator('.toast').filter({ hasText: 'Posted on the tag page' }),
    ).toBeVisible();
    await expect(page.getByTestId('emergency-activity').getByText(NOTE)).toBeVisible();
    await finder.reload();
    const board = finder.locator('[data-area="board"]');
    await expect(board.getByRole('heading', { name: 'Messages' })).toBeVisible();
    await expect(board.getByText("From Momo's family")).toBeVisible();
    await expect(board.getByText(NOTE)).toBeVisible();
    const narrow = await box(finder, 'help');
    const boardBox = await box(finder, 'board');
    expect(narrow.width).toBeLessThan(found.width * 1.3);
    expect(boardBox.x + boardBox.width).toBeLessThanOrEqual(narrow.x + 2);

    // The finder sends a message and sees it under "A finder" right away, with "Sent" still there.
    await finder.getByLabel('Message (anyone with this tag can read it)').fill(FINDER);
    await finder.getByRole('button', { name: 'Send to the owner' }).click();
    await expect(finder.getByRole('status')).toHaveText('Sent. Thank you for helping.');
    const entry = finder.locator('ul.msgs li').filter({ hasText: 'A finder' });
    await expect(entry).toContainText(FINDER);
    await expect(finder.getByRole('status')).toHaveText('Sent. Thank you for helping.');

    // The send fetched the page again, which must not count as a second scan (F13-22).
    await page.goto('/emergency');
    const activity = page.locator('[data-area="activity"]');
    await expect(activity.getByText('Opened once since this link was made')).toBeVisible();
    await expect(activity.getByText(FINDER)).toBeVisible();

    // Hide: the finder's message leaves the board, the owner's note stays.
    await activity.getByRole('button', { name: 'Hide from the tag page' }).click();
    await expect(
      page.locator('.toast').filter({ hasText: 'Hidden from the tag page' }),
    ).toBeVisible();
    await expect(activity.getByText('Hidden', { exact: true })).toBeVisible();
    await finder.reload();
    await expect(finder.locator('[data-area="board"]').getByText(NOTE)).toBeVisible();
    await expect(finder.getByText(FINDER)).toHaveCount(0);

    // The pet is lost, then found: the reunion dialog offers a new link.
    await page.getByRole('button', { name: 'Mark Momo as lost' }).click();
    await page.getByLabel('Message for a finder').fill('Please call me');
    await page.getByRole('button', { name: 'Mark as lost', exact: true }).click();
    await expect(page.getByRole('button', { name: 'Turn off lost mode' })).toBeVisible();
    await waitSynced(page);
    await page.getByRole('button', { name: 'Turn off lost mode' }).click();
    const reunion = page.getByRole('dialog', { name: 'Momo is home!' });
    await expect(reunion).toBeVisible();
    await reunion.getByRole('button', { name: 'Make a new link' }).click();
    await expect(reunion).toBeHidden();
    await expect(page.locator('.toast').filter({ hasText: 'New link ready' })).toBeVisible();
    const fresh = new URL((await page.getByTestId('emergency-link').textContent()) ?? '').pathname;
    expect(fresh).not.toBe(path);
    await expect(page.getByRole('button', { name: 'Print card' })).toBeFocused();

    // The old address shows the Gone state; the new one has no Messages card.
    await finder.goto(path);
    await expect(finder.getByText('This link is no longer active.')).toBeVisible();
    await finder.goto(fresh);
    await expect(finder.getByRole('heading', { level: 1, name: 'Momo' })).toBeVisible();
    await expect(finder.getByRole('heading', { name: 'Messages' })).toHaveCount(0);
  } finally {
    await context.close();
  }
});
