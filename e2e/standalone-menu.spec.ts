import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { signUp, waitSynced } from './support/app';

// QA-62 (SPEC-petcare-003 5.9.5, P1-5.4): in the installed app the page has no text selection and no
// long-press menu, except in fields and copyable values; the browser tab is unchanged.
// [A] The standalone half relies on Chromium honouring an emulated `display-mode` (CDP
// Emulation.setEmulatedMedia). Chromium 156 does not (it honours prefers-color-scheme and the like,
// but matchMedia('(display-mode: standalone)') stays false). The second test then skips and says
// so, never passing on a faked media; P1-5.2 and P1-5.3 (unit) carry the behaviour and the owner
// checks on the phone. It runs for real the day a Chromium honours the emulation.

const STANDALONE = '(display-mode: standalone)';

/** Records, for every contextmenu event, whether the default was prevented once it had bubbled. */
const recordMenus = (page: Page) =>
  page.evaluate(() => {
    const w = window as unknown as { menus?: boolean[] };
    w.menus = [];
    window.addEventListener('contextmenu', (e) => w.menus?.push(e.defaultPrevented));
  });
const lastMenu = (page: Page) =>
  page.evaluate(() => {
    const w = window as unknown as { menus: boolean[] };
    return w.menus.at(-1);
  });
const computed = (page: Page, selector: string, property: string) =>
  page
    .locator(selector)
    .first()
    .evaluate((el, p) => getComputedStyle(el).getPropertyValue(p), property);

/** A pet with a microchip number, a card with a phone, and a tag link, on S-33. */
async function setUp(page: Page) {
  await signUp(page, 'standalone');

  // A pet with a microchip number, a card with a phone, and a tag link.
  await page.getByRole('link', { name: 'Add a pet' }).first().click();
  await page.getByLabel('Name', { exact: true }).fill('Momo');
  await page.getByRole('button', { name: 'Continue' }).click();
  await page.getByLabel('Microchip number').fill('985112003456789');
  await page.getByRole('button', { name: 'Save pet' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Momo' })).toBeVisible();
  await page.getByRole('link', { name: 'Emergency card' }).click();
  await page.getByRole('button', { name: 'Set up card' }).click();
  await page.getByLabel('My phone number', { exact: true }).check();
  await page.getByLabel('Phone number to show').fill('+1 555 0100');
  await page.getByRole('button', { name: 'Save card' }).click();
  await expect(page.locator('.toast').filter({ hasText: 'Saved.' })).toBeVisible();
  await waitSynced(page);
  await page.getByRole('button', { name: 'Create link' }).click();
  await expect(page.getByTestId('emergency-link')).toBeVisible();
}

test('the copyable values carry data-copyable, and the browser tab keeps its menu', async ({
  page,
}) => {
  await setUp(page);
  // The copyable values carry data-copyable (these hold in a browser tab too).
  await expect(page.locator('.chip-id[data-copyable]')).toContainText('985112003456789');
  await expect(page.getByTestId('emergency-link')).toHaveAttribute('data-copyable');
  await expect(page.locator('[data-area="found"] [data-copyable]')).toHaveText('+1 555 0100');

  // The browser tab: selectable, and the menu is left to the browser.
  await recordMenus(page);
  expect(await page.evaluate((q) => matchMedia(q).matches, STANDALONE)).toBe(false);
  expect(await computed(page, 'body', 'user-select')).not.toBe('none');
  await page.getByRole('button', { name: 'Edit card' }).first().click({ button: 'right' });
  expect(await lastMenu(page)).toBe(false);
  await page.keyboard.press('Escape');
});

test('installed app: no selection or long-press menu except fields and copyable values', async ({
  page,
  context,
  browserName,
}) => {
  test.skip(browserName !== 'chromium', 'CDP media emulation is Chromium only');
  // Probe first, so a Chromium that ignores the emulation skips before the sign-up and set-up.
  await page.goto('/');
  // Installed: display-mode standalone, as Chromium emulates it.
  const cdp = await context.newCDPSession(page);
  await cdp.send('Emulation.setEmulatedMedia', {
    features: [{ name: 'display-mode', value: 'standalone' }],
  });
  const honoured = await page.evaluate((q) => matchMedia(q).matches, STANDALONE);
  test.skip(
    !honoured,
    'Chromium ignores an emulated display-mode [A]: P1-5.2 and P1-5.3 carry it; the owner checks on the phone',
  );
  await setUp(page);
  await recordMenus(page);
  expect(await computed(page, 'body', 'user-select')).toBe('none');
  expect(await computed(page, 'body', '-webkit-touch-callout')).toBe('none');

  // Fields and copyable values keep text selection.
  await page.getByRole('button', { name: 'Edit card' }).first().click();
  const field = page.getByLabel('Phone number to show');
  await expect(field).toBeVisible();
  expect(await computed(page, 'input[type="text"], input:not([type])', 'user-select')).toBe('text');
  expect(await field.evaluate((el) => getComputedStyle(el).userSelect)).toBe('text');
  await page.keyboard.press('Escape');
  await expect(field).toBeHidden();
  expect(await computed(page, '[data-testid="emergency-link"]', 'user-select')).toBe('text');
  expect(await computed(page, '.chip-id[data-copyable]', 'user-select')).toBe('text');

  // The menu: prevented on a button and a row, not on a copyable value or the link's code.
  await page.getByRole('button', { name: 'Edit card' }).first().click({ button: 'right' });
  expect(await lastMenu(page)).toBe(true);
  await page.getByTestId('emergency-link').click({ button: 'right' });
  expect(await lastMenu(page)).toBe(false);
  await page.locator('.chip-id[data-copyable]').click({ button: 'right' });
  expect(await lastMenu(page)).toBe(false);
  await page.locator('[data-area="found"] [data-copyable]').click({ button: 'right' });
  expect(await lastMenu(page)).toBe(false);

  // Leaving standalone gives the tab back its menu: the listener decides per event.
  await cdp.send('Emulation.setEmulatedMedia', { features: [{ name: 'display-mode', value: '' }] });
  await page.getByRole('button', { name: 'Edit card' }).first().click({ button: 'right' });
  expect(await lastMenu(page)).toBe(false);
});
