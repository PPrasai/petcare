import { expect, test } from './support/test';
import type { Browser, ElementHandle, Page } from './support/test';
import { addPet, signUp } from './support/app';
import { appBaseURL } from './support/base-url';
import { openPicker, openVaccinationForm } from './support/controls';
import { enter } from './support/matrix';
import { SCREENS } from './support/screens';

// QA-76, SPEC-petcare-003 §5.12.2 M2-6 (AC-198), UQ-13. Written from the SPEC and the frozen item; red until
// pr4-05-overlays and pr4-06-toast. Under `reduce` things that appear may fade in, and things that leave go at
// once: every running animation's keyframes set only `opacity`, a closed dialog's `display` is `none` right after
// the close, a sheet's body is gone at once, and a toast has no leaving copy. This spec sets `reduce` itself,
// so it does not depend on the config default. (09t appends M3-5 to this file.)
test.use({ reducedMotion: 'reduce' });

const screen = (id: string) => {
  const found = SCREENS.find((s) => s.id === id);
  if (!found) throw new Error(`no screen state ${id}`);
  return found;
};
const LINK_SHEET = screen('S-28 link sheet');
const LINK_DIALOG = screen('S-33 link dialog');

async function account(browser: Browser, width: number) {
  const context = await browser.newContext({
    viewport: { width, height: width < 860 ? 844 : 900 },
    reducedMotion: 'reduce',
    baseURL: appBaseURL(),
  });
  context.setDefaultTimeout(15_000);
  const page = await context.newPage();
  await signUp(page, 'm2r');
  return { context, page };
}

interface Watch {
  problems: string[];
  check: () => void;
}
type WatchWindow = Window & { __m2?: Watch };

/**
 * Starts recording, on the page, every running animation whose keyframes set a property but `opacity` (the
 * same reading as rule 7 of `pebble-layout.spec.ts`, from `document.getAnimations()` and `getKeyframes()`).
 * It samples at each `animationstart` and `transitionrun`, so a fade that ends within a frame is seen.
 */
const watch = (page: Page) =>
  page.evaluate(() => {
    const NOT_PROPERTIES = new Set(['offset', 'computedOffset', 'easing', 'composite']);
    const state: Watch = {
      problems: [],
      check: () => {
        for (const animation of document.getAnimations()) {
          const effect = animation.effect;
          if (!(effect instanceof KeyframeEffect)) continue;
          if (Number(effect.getComputedTiming().duration) === 0) continue;
          const others = [
            ...new Set(
              effect
                .getKeyframes()
                .flatMap((frame) => Object.keys(frame))
                .filter((key) => !NOT_PROPERTIES.has(key) && key !== 'opacity'),
            ),
          ];
          if (others.length > 0) {
            const target = effect.target;
            state.problems.push(
              `<${target?.tagName.toLowerCase() ?? '?'} class="${target?.getAttribute('class') ?? ''}"> sets ${others.join(', ')}`,
            );
          }
        }
      },
    };
    (window as WatchWindow).__m2 = state;
    for (const type of ['animationstart', 'transitionrun'])
      document.addEventListener(type, state.check, true);
  });

/** What the recording saw, after one more look. Empty when every animation set only opacity. */
const verdict = (page: Page) =>
  page.evaluate(() => {
    const state = (window as WatchWindow).__m2;
    if (!state) throw new Error('watch() was not called');
    state.check();
    return state.problems;
  });

/** The dialog's own state right after it closed: `display` and, for a sheet, the text of its body. */
const closed = (handle: ElementHandle<HTMLElement>) =>
  handle.evaluate((el) => ({
    display: getComputedStyle(el).display,
    text: (el.textContent ?? '').trim(),
  }));

/** Opens a dialog with `open`, closes it with `close`, and checks M2-6 on it. */
async function dialogCase(
  page: Page,
  name: string,
  open: () => Promise<void>,
  dialogName: string | RegExp,
  close: () => Promise<void>,
  sheet: boolean,
) {
  await test.step(name, async () => {
    await watch(page);
    await open();
    const dialog = page.getByRole('dialog', { name: dialogName });
    await expect(dialog).toBeVisible();
    const handle = (await dialog.elementHandle()) as ElementHandle<HTMLElement> | null;
    if (!handle) throw new Error(`${name}: no element`);
    await close();
    await expect(page.locator('dialog[open]')).toHaveCount(0);
    // Right after the close, in the next evaluate: no exit is left to run.
    const after = await closed(handle);
    expect(after.display, `${name}: display right after close`).toBe('none');
    if (sheet) expect(after.text, `${name}: a sheet's body is gone at once`).toBe('');
    expect(await verdict(page), `${name}: only opacity animates`).toEqual([]);
  });
}

test('M2-6: under reduce overlays only fade in and close at once', async ({ browser }) => {
  test.setTimeout(600_000);
  for (const width of [390, 1280]) {
    const { context, page } = await account(browser, width);
    try {
      // The pet "Momo" and the state's own steps come from `enter`.
      await enter(page, LINK_DIALOG, browser);
      const tag = `${width}px`;

      await dialogCase(
        page,
        `${tag}, drawer sheet`,
        async () => {
          await page.goto('/');
          await page.getByRole('link', { name: 'Momo' }).first().click();
          await page.getByRole('tab', { name: 'Health' }).click();
          await openVaccinationForm(page);
        },
        'Add vaccination',
        () => page.keyboard.press('Escape'),
        true,
      );

      await dialogCase(
        page,
        `${tag}, dialog sheet`,
        async () => {
          await page.goto('/settings');
          await LINK_SHEET.ready(page);
          const sw = page.getByRole('switch', { name: 'Calendar feed' });
          await expect(sw).toBeEnabled();
          await sw.click();
        },
        'Calendar',
        () => page.keyboard.press('Escape'),
        true,
      );

      await dialogCase(
        page,
        `${tag}, wide (Log)`,
        async () => {
          await page.goto('/');
          await page.getByTestId('log-open').locator('visible=true').first().click();
        },
        'Log something',
        () => page.keyboard.press('Escape'),
        true,
      );

      await dialogCase(
        page,
        `${tag}, confirmation`,
        () => enter(page, LINK_DIALOG, browser),
        'Make a new link?',
        () =>
          page
            .getByRole('dialog', { name: 'Make a new link?' })
            .getByRole('button', { name: 'Cancel' })
            .click(),
        false,
      );

      await test.step(`${tag}, picker`, async () => {
        await page.goto('/');
        await page.getByRole('link', { name: 'Momo' }).first().click();
        await page.getByRole('tab', { name: 'Health' }).click();
        const form = await openVaccinationForm(page);
        await watch(page);
        const panel = await openPicker(page, 'Given by');
        const handle = (await panel.elementHandle()) as ElementHandle<HTMLElement> | null;
        if (!handle) throw new Error('the picker panel has no element');
        await page.keyboard.press('Escape');
        await expect(page.locator('.pickpanel:popover-open')).toHaveCount(0);
        expect((await closed(handle)).display, 'the panel is gone right after close').toBe('none');
        expect(await verdict(page), 'picker: only opacity animates').toEqual([]);
        await expect(form).toBeVisible();
      });
    } finally {
      await context.close();
    }

    // The toast, in its own account: the state steps above already saved the card, and a toast comes from that save.
    const fresh = await account(browser, width);
    try {
      const page = fresh.page;
      await addPet(page, 'Momo');
      await page.goto('/emergency');
      await page.getByRole('button', { name: 'Set up card' }).click();
      await page.getByLabel('My phone number', { exact: true }).check();
      await page.getByLabel('Phone number to show').fill('+1 555 0100');
      // The toast timer is driven by the clock, never by a wait (WAVES §1.14); the pointer is off it.
      await page.clock.install();
      await page.mouse.move(0, 0);
      await watch(page);
      await page.getByRole('button', { name: 'Save card' }).click();
      const toast = page.locator('.toast').filter({ hasText: 'Saved.' });
      await expect(toast).toBeVisible();
      await page.clock.runFor(5_000);
      // At once: no leaving copy is left beside it, and the region holds nothing.
      await expect(page.locator('.toast')).toHaveCount(0);
      expect(await verdict(page), `${width}px toast: only opacity animates`).toEqual([]);
    } finally {
      await fresh.context.close();
    }
  }
});
