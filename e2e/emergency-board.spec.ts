import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { addPet, signUp, waitSynced } from './support/app';

// QA-50 (c), DIS-petcare-013: the message board of an emergency link, end to end. The owner leaves
// a note, a finder (another browser context, no account) reads it and sends a message, the owner
// hides that message, and a new link after the pet is home clears the board. QA-53 (c),
// DIS-petcare-015: the open finder page picks up a note without a reload (the clock moves 31 s),
// the finder can send again, and neither refreshing nor sending counts as a scan.

const NOTE = 'Call us any time, she is shy';
const FINDER = 'I saw her near the bridge';
const SECOND = 'She went toward the river';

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
    await finder.clock.install();
    // The finder page's card GETs (not /board, /reply or /photo): each one records a scan.
    const cardGets: string[] = [];
    finder.on('request', (request) => {
      if (
        request.method() === 'GET' &&
        new URL(request.url()).pathname === `/api/public/emergency/${path.split('/').pop()}`
      )
        cardGets.push(request.url());
    });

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
    // The finder page is still open: the board is read again after 30 s, no reload.
    await finder.clock.fastForward(31_000);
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
    await expect(finder.getByRole('status').filter({ hasText: 'Sent.' })).toHaveText(
      'Sent. Thank you for helping.',
    );
    const entry = finder.locator('ul.msgs li').filter({ hasText: 'A finder' });
    await expect(entry).toContainText(FINDER);
    await expect(finder.getByRole('status').filter({ hasText: 'Sent.' })).toHaveText(
      'Sent. Thank you for helping.',
    );

    // The send read the board, not the card: no second scan (F13-22, CON-petcare-003 2.7.6).
    // `page.clock` moves only the browser's clock, not the server's 10-minute scan de-dup window,
    // so "Opened once" alone would hide a client that went back to the card. The request count
    // is the check: the card is read once across the load, the refresh and both sends (QA-53 c).
    // After 10 minutes the finder sends again; the check-back line and the button were there.
    await expect(finder.getByText('The owner may answer on this page.')).toBeVisible();
    await finder.clock.fastForward(10 * 60_000 + 1_000);
    await finder.getByRole('button', { name: 'Send another message' }).click();
    const message = finder.getByLabel('Message (anyone with this tag can read it)');
    await expect(message).toBeFocused();
    await expect(message).toHaveValue('');
    await message.fill(SECOND);
    await finder.getByRole('button', { name: 'Send to the owner' }).click();
    await expect(finder.getByText('Sent. Thank you for helping.')).toBeVisible();
    await expect(finder.locator('ul.msgs li').filter({ hasText: SECOND })).toBeVisible();

    expect(cardGets).toHaveLength(1);

    await page.goto('/emergency');
    const activity = page.locator('[data-area="activity"]');
    await expect(activity.getByText('Opened once since this link was made')).toBeVisible();
    await expect(activity.getByText(FINDER)).toBeVisible();
    await expect(activity.getByText(SECOND)).toBeVisible();

    // Reply only focuses the composer; it fills nothing (DIS-petcare-015 C4 (a)).
    await activity.getByRole('button', { name: 'Reply on the tag page' }).first().click();
    await expect(page.getByLabel('Leave a message for finders')).toBeFocused();
    await expect(page.getByLabel('Leave a message for finders')).toHaveValue('');

    // Hide: the finder's message leaves the board, the owner's note stays.
    await activity
      .locator('li')
      .filter({ hasText: FINDER })
      .getByRole('button', { name: 'Hide from the tag page' })
      .click();
    await expect(
      page.locator('.toast').filter({ hasText: 'Hidden from the tag page' }),
    ).toBeVisible();
    await expect(activity.getByText('Hidden', { exact: true })).toBeVisible();
    // The open finder page drops it on its next board read, without a reload.
    await finder.clock.fastForward(31_000);
    await expect(finder.getByText(FINDER)).toHaveCount(0);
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
