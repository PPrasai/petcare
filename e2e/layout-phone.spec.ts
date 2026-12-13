import { expect, test } from './support/test';
import type { Page } from './support/test';
import { addPet, addReminder, signUp } from './support/app';

// QA-33: on a phone there is no horizontal overflow, no visible scrollbar, five bottom-bar items,
// and the profile tabs change by swiping as well as by tapping.
test.use({ viewport: { width: 390, height: 844 }, hasTouch: true });

const overflow = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);

/**
 * WebKit has no CDP and no touch input in Playwright, so there the gesture is dispatched as the
 * pointer events the swipe engine reads (SPEC-petcare-003 5.12.3, M3-7): a `pointerdown`, four
 * `pointermove`s (so the 10 px lock is reached) and a `pointerup`, each a `PointerEvent` with
 * `pointerId: 1`, `isPrimary: true` and `pointerType: 'touch'` at the element under the start point.
 * Each has a time stamp the spec sets, 16 ms apart, so the speed of the drag never depends on the clock.
 */
async function swipeByEvents(
  page: Page,
  from: { x: number; y: number },
  to: { x: number; y: number },
) {
  await page.evaluate(
    ({ from, to }) => {
      // The events go to whatever is under the finger: the panel, or an open dialog over it.
      const panel = document.elementFromPoint(from.x, from.y);
      if (!panel) throw new Error('nothing under the finger');
      let stamp = 5000;
      const fire = (type: string, point: { x: number; y: number }) => {
        const event = new PointerEvent(type, {
          bubbles: true,
          cancelable: true,
          composed: true,
          pointerId: 1,
          isPrimary: true,
          pointerType: 'touch',
          clientX: point.x,
          clientY: point.y,
          button: type === 'pointermove' ? -1 : 0,
          buttons: type === 'pointerup' ? 0 : 1,
        });
        Object.defineProperty(event, 'timeStamp', { value: stamp });
        panel.dispatchEvent(event);
      };
      fire('pointerdown', from);
      for (let i = 1; i <= 4; i++) {
        stamp += 16;
        fire('pointermove', {
          x: from.x + ((to.x - from.x) * i) / 4,
          y: from.y + ((to.y - from.y) * i) / 4,
        });
      }
      fire('pointerup', to);
    },
    { from, to },
  );
}

async function swipe(page: Page, from: { x: number; y: number }, to: { x: number; y: number }) {
  if (page.context().browser()?.browserType().name() !== 'chromium') {
    await swipeByEvents(page, from, to);
    return;
  }
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Input.dispatchTouchEvent', {
    type: 'touchStart',
    touchPoints: [{ x: from.x, y: from.y }],
  });
  await cdp.send('Input.dispatchTouchEvent', {
    type: 'touchMove',
    touchPoints: [{ x: (from.x + to.x) / 2, y: (from.y + to.y) / 2 }],
  });
  await cdp.send('Input.dispatchTouchEvent', {
    type: 'touchEnd',
    touchPoints: [{ x: to.x, y: to.y }],
  });
  await cdp.detach();
}

test('the phone layout has five bottom-bar items, no overflow and no scrollbars', async ({
  page,
}) => {
  await signUp(page, 'phone');
  await addPet(page, 'Momo');

  const nav = page.getByRole('navigation', { name: 'Main' });
  await expect(nav.locator('.lnk')).toHaveCount(5);
  await expect(nav.getByRole('link', { name: 'Home' })).toBeVisible();
  await expect(nav.getByRole('link', { name: 'Expenses' })).toBeVisible();
  await expect(nav.getByTestId('log-open')).toBeVisible();
  await expect(nav.getByRole('link', { name: 'Emergency' })).toBeVisible();
  await expect(nav.getByRole('link', { name: 'More' })).toBeVisible();

  for (const path of ['/', '/expenses', '/emergency', '/more']) {
    await page.goto(path);
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    expect(await overflow(page), `${path} overflows horizontally`).toBeLessThanOrEqual(0);
  }

  // The tab strip scrolls sideways without showing a scrollbar.
  await page.goto('/');
  await page.getByTestId('pet-row').first().click();
  const bar = await page.getByRole('tablist').evaluate((el) => ({
    scrollbar: getComputedStyle(el).scrollbarWidth,
  }));
  expect(bar.scrollbar).toBe('none');
  expect(await overflow(page)).toBeLessThanOrEqual(0);
});

test('swiping the profile changes the tab, and the tabs work from the keyboard', async ({
  page,
}) => {
  await signUp(page, 'swipe');
  await addPet(page, 'Momo');

  const tab = (name: string) => page.getByRole('tab', { name, exact: true });
  await expect(tab('Overview')).toHaveAttribute('aria-selected', 'true');

  const box = await page.getByRole('tabpanel').boundingBox();
  if (!box) throw new Error('the tab panel has no box');
  const y = box.y + 80;
  await swipe(page, { x: 330, y }, { x: 60, y });
  await expect(tab('Health')).toHaveAttribute('aria-selected', 'true');
  await swipe(page, { x: 330, y }, { x: 60, y });
  await expect(tab('Care')).toHaveAttribute('aria-selected', 'true');
  await swipe(page, { x: 60, y }, { x: 330, y });
  await expect(tab('Health')).toHaveAttribute('aria-selected', 'true');

  // A mostly vertical drag does not change the tab.
  await swipe(page, { x: 200, y }, { x: 140, y: y + 200 });
  await expect(tab('Health')).toHaveAttribute('aria-selected', 'true');

  // Keyboard: arrows move between tabs, Home and End jump.
  await tab('Health').focus();
  await page.keyboard.press('ArrowRight');
  await expect(tab('Care')).toHaveAttribute('aria-selected', 'true');
  await expect(tab('Care')).toBeFocused();
  await page.keyboard.press('End');
  await expect(tab('Files')).toHaveAttribute('aria-selected', 'true');
  await page.keyboard.press('Home');
  await expect(tab('Overview')).toHaveAttribute('aria-selected', 'true');
});

test('swiping inside an open dialog keeps the dialog and its input, and the tab', async ({
  page,
}) => {
  await signUp(page, 'swipe-dialog');
  await addPet(page, 'Momo');

  const tab = (name: string) => page.getByRole('tab', { name, exact: true });
  await tab('Health').click();
  await page.getByRole('button', { name: 'Add a vaccination' }).click();
  const vaccine = page.getByLabel('Vaccine', { exact: true });
  await vaccine.fill('Rabies');

  const dialog = page.locator('dialog[open]');
  const box = await dialog.boundingBox();
  if (!box) throw new Error('the dialog has no box');
  const y = box.y + Math.min(80, box.height / 2);
  await swipe(page, { x: 330, y }, { x: 60, y });
  await swipe(page, { x: 60, y }, { x: 330, y });

  await expect(tab('Health')).toHaveAttribute('aria-selected', 'true');
  await expect(dialog).toBeVisible();
  await expect(vaccine).toHaveValue('Rabies');

  // The page behind an open dialog does not scroll.
  const pageOverflow = () =>
    page.evaluate(() => getComputedStyle(document.documentElement).overflow);
  expect(await pageOverflow()).toBe('hidden');

  // A swipe on the backdrop does nothing either; a tap there closes the dialog. The form has
  // unsaved input, so it asks first (SPEC-003 §5.10.3 S2; DIS-petcare-025), and Discard closes it.
  await swipe(page, { x: 330, y: 20 }, { x: 60, y: 20 });
  await expect(dialog).toBeVisible();
  await expect(tab('Health')).toHaveAttribute('aria-selected', 'true');
  await page.mouse.click(195, 20);
  const confirm = page.getByRole('dialog', { name: 'Discard this new vaccination?' });
  await expect(confirm).toBeVisible();
  await confirm.getByRole('button', { name: 'Discard', exact: true }).click();
  await expect(dialog).toHaveCount(0);
  expect(await pageOverflow()).not.toBe('hidden');
  await expect(tab('Health')).toHaveAttribute('aria-selected', 'true');
});

test('a tap outside an open task menu only closes it', async ({ page }) => {
  await signUp(page, 'menu-outside');
  await addPet(page, 'Momo');
  const tab = (name: string) => page.getByRole('tab', { name, exact: true });
  await tab('Care').click();
  await addReminder(page, { title: 'Breakfast', repeat: 'Once', time: '00:01' });

  const menu = page.locator('details.moremenu').first();
  await page
    .getByLabel(/^More actions: Breakfast/)
    .first()
    .click();
  await expect(menu).toHaveAttribute('open', '');

  // The tap lands on another tab: the menu closes and the tab stays.
  await tab('Overview').click();
  await expect(menu).not.toHaveAttribute('open', '');
  await expect(tab('Care')).toHaveAttribute('aria-selected', 'true');

  // With the menu closed, the same tap works.
  await tab('Overview').click();
  await expect(tab('Overview')).toHaveAttribute('aria-selected', 'true');
});

// PO-002 Q-04 (P8): the phone header is 72 px, conditions stay on one line, and the header
// collapses to the name and the tabs once it has scrolled away.
test('the phone profile header is 72 px and collapses to name and tabs on scroll', async ({
  page,
}) => {
  await signUp(page, 'header');
  await addPet(page, 'Momo');
  const av = page.locator('.ph .av');
  const box = await av.boundingBox();
  expect(Math.round(box?.height ?? 0)).toBe(72);
  expect(Math.round(box?.width ?? 0)).toBe(72);

  const tabs = page.getByRole('tablist');
  const caption = () => tabs.evaluate((el) => getComputedStyle(el, '::before').content);
  expect(await caption()).toBe('none');

  // Make the page long enough to scroll, then scroll the header out of view.
  await page.evaluate(() => {
    const pane = document.querySelector('.tabpane');
    if (pane) (pane as HTMLElement).style.minHeight = '2400px';
  });
  await page.evaluate(() => window.scrollTo(0, 600));
  await expect(page.locator('.detail')).toHaveAttribute('data-collapsed', 'true');
  expect(await caption()).toContain('Momo');
  const top = await tabs.evaluate((el) => Math.round(el.getBoundingClientRect().top));
  expect(top).toBeLessThanOrEqual(1);
  await expect(page.getByRole('tab', { name: 'Health' })).toBeVisible();

  await page.evaluate(() => window.scrollTo(0, 0));
  await expect(page.locator('.detail')).toHaveAttribute('data-collapsed', 'false');
});
