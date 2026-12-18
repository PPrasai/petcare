import { expect, test } from './support/test';
import type { Browser, ElementHandle, Page } from './support/test';
import { addPet, signUp } from './support/app';
import { appBaseURL } from './support/base-url';
import { openPicker, openVaccinationForm } from './support/controls';
import { enter } from './support/matrix';
import { neighbour, pane as profilePane, waitForNeighbours } from './support/profile';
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
 * The recorder, run in the page: it records every running animation whose keyframes set a property but
 * `opacity` (the same reading as rule 7 of `pebble-layout.spec.ts`, from `document.getAnimations()` and
 * `getKeyframes()`). It samples at each `animationstart` and `transitionrun`, so a fade that ends within a
 * frame is seen. Run again in a page that already has it, it only clears what it recorded.
 */
const installWatch = () => {
  const w = window as WatchWindow;
  if (w.__m2) {
    w.__m2.problems.length = 0;
    return;
  }
  const NOT_PROPERTIES = new Set(['offset', 'computedOffset', 'easing', 'composite']);
  const recorder: Watch = {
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
          recorder.problems.push(
            `<${target?.tagName.toLowerCase() ?? '?'} class="${target?.getAttribute('class') ?? ''}"> sets ${others.join(', ')}`,
          );
        }
      }
    },
  };
  w.__m2 = recorder;
  for (const type of ['animationstart', 'transitionrun'])
    document.addEventListener(type, recorder.check, true);
};

const withInitScript = new WeakSet<Page>();

/**
 * Starts recording on the page now and on every document it loads later: the recorder is also an init
 * script, so a `page.goto` inside an `open` step does not drop it (F-01).
 */
const watch = async (page: Page) => {
  if (!withInitScript.has(page)) {
    withInitScript.add(page);
    await page.addInitScript(installWatch);
  }
  await page.evaluate(installWatch);
};

/** What the recording saw, after one more look. Empty when every animation set only opacity. */
const verdict = (page: Page) =>
  page.evaluate(() => {
    const state = (window as WatchWindow).__m2;
    if (!state) throw new Error('watch() was not called');
    state.check();
    return state.problems;
  });

/**
 * The dialog's own state right after it closed. A drawer in the form stack leaves the document the moment its exit
 * ends (under reduce, at once: `FormStackHost` drops the level on `onExited`), and a node that is no longer there
 * has no `display`: it counts as gone, as `none` does.
 */
const closed = (handle: ElementHandle<HTMLElement>) =>
  handle.evaluate((el) => ({
    connected: el.isConnected,
    display: el.isConnected ? getComputedStyle(el).display : 'none',
    text: el.isConnected ? (el.textContent ?? '').trim() : '',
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
    // Right after the close: no exit is left to run. React drops a sheet's body in the commit that follows the
    // close, so the read waits for that one frame (two animation frames, not a time); a body held for a
    // `--dur-3` exit, or a display that stays, is still seen.
    await page.evaluate(
      () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))),
    );
    const after = await closed(handle);
    expect(after.display, `${name}: display right after close`).toBe('none');
    if (sheet) expect(after.text, `${name}: a sheet's body is gone at once`).toBe('');
    expect(await verdict(page), `${name}: only opacity animates`).toEqual([]);
  });
}

/** One M2-6 case at `width`, on a new account that has the pet "Momo" and the S-33 states' own steps. */
function overlayCase(
  width: number,
  name: string,
  run: (page: Page, browser: Browser, tag: string) => Promise<void>,
) {
  test(`M2-6: under reduce overlays only fade in and close at once, ${width}px, ${name}`, async ({
    browser,
  }) => {
    const { context, page } = await account(browser, width);
    try {
      // The pet "Momo" and the state's own steps come from `enter`.
      await enter(page, LINK_DIALOG, browser);
      await run(page, browser, `${width}px`);
    } finally {
      await context.close();
    }
  });
}

for (const width of [390, 1280]) {
  overlayCase(width, 'drawer sheet', (page, _browser, tag) =>
    dialogCase(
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
    ),
  );

  overlayCase(width, 'dialog sheet', (page, _browser, tag) =>
    dialogCase(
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
    ),
  );

  overlayCase(width, 'wide (Log)', (page, _browser, tag) =>
    dialogCase(
      page,
      `${tag}, wide (Log)`,
      async () => {
        await page.goto('/');
        await page.getByTestId('log-open').locator('visible=true').first().click();
      },
      'Log something',
      () => page.keyboard.press('Escape'),
      true,
    ),
  );

  overlayCase(width, 'confirmation', (page, browser, tag) =>
    dialogCase(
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
    ),
  );

  overlayCase(width, 'picker', async (page) => {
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

  // The toast, in its own account: the state steps above already saved the card, and a toast comes from that save.
  test(`M2-6: under reduce a toast has no leaving copy, ${width}px`, async ({ browser }) => {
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
      // Records whether a `.toast.leaving` node ever exists, however briefly: a leaving copy that lived for one
      // frame would pass a count taken after the dismiss (F-24). The observer runs before the save's click.
      await page.evaluate(() => {
        const w = window as Window & { __leaving?: boolean };
        w.__leaving = false;
        const isLeaving = (node: Node) =>
          node instanceof Element &&
          (node.matches('.toast.leaving') || !!node.querySelector('.toast.leaving'));
        // The records say what was added or restyled even when the node is gone again by the time this runs.
        new MutationObserver((records) => {
          for (const r of records) {
            if (isLeaving(r.target) || [...r.addedNodes].some(isLeaving)) w.__leaving = true;
          }
        }).observe(document.documentElement, {
          subtree: true,
          childList: true,
          attributes: true,
          attributeFilter: ['class'],
        });
      });
      await page.getByRole('button', { name: 'Save card' }).click();
      const toast = page.locator('.toast').filter({ hasText: 'Saved.' });
      await expect(toast).toBeVisible();
      await page.clock.runFor(5_000);
      // At once: no leaving copy is left beside it, and the region holds nothing.
      await expect(page.locator('.toast')).toHaveCount(0);
      expect(
        await page.evaluate(() => (window as Window & { __leaving?: boolean }).__leaving),
        `${width}px toast: a leaving copy was never in the page`,
      ).toBe(false);
      expect(await verdict(page), `${width}px toast: only opacity animates`).toEqual([]);
    } finally {
      await fresh.context.close();
    }
  });
}

// ---- M3-5 (sprint 09t, slice M3: the swipe under reduce; AC-237, QA-76, UQ-13) ----

type TouchWindow = Window & { __m3Target?: Element };

/**
 * One synthetic touch `PointerEvent` (`pointerId: 1`, `isPrimary`, `pointerType: 'touch'`) with a time stamp of
 * the spec's own, so the speed of the drag is the spec's and no wait is made (WAVES section 1.4, 1.14). The
 * target is what lies under the finger at the `pointerdown`.
 */
const touch = (
  page: Page,
  type: 'pointerdown' | 'pointermove' | 'pointerup',
  x: number,
  y: number,
  t: number,
) =>
  page.evaluate(
    ({ type, x, y, t }) => {
      const w = window as TouchWindow;
      if (type === 'pointerdown') {
        const hit = document.elementFromPoint(x, y);
        if (!hit) throw new Error(`nothing under the finger at ${x},${y}`);
        w.__m3Target = hit;
      }
      const event = new PointerEvent(type, {
        bubbles: true,
        cancelable: true,
        composed: true,
        pointerId: 1,
        isPrimary: true,
        pointerType: 'touch',
        clientX: x,
        clientY: y,
        button: type === 'pointermove' ? -1 : 0,
        buttons: type === 'pointerup' ? 0 : 1,
      });
      Object.defineProperty(event, 'timeStamp', { value: t });
      w.__m3Target?.dispatchEvent(event);
    },
    { type, x, y, t },
  );

test('M3-5: under reduce a swipe changes the tab without moving the page', async ({ browser }) => {
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
    hasTouch: true,
    reducedMotion: 'reduce',
    baseURL: appBaseURL(),
  });
  context.setDefaultTimeout(15_000);
  const page = await context.newPage();
  try {
    await page.goto('/sign-in');
    await page.getByRole('button', { name: 'Try the demo' }).click();
    await expect(page.getByRole('navigation', { name: 'Main' })).toBeVisible();
    await page.getByTestId('pet-row').first().click();
    const tab = (name: string) => page.getByRole('tab', { name, exact: true });
    // Each lazy pane in once, so no placeholder stands in the pane while it is dragged.
    for (const name of ['Care', 'Health']) {
      await tab(name).click();
      await expect(tab(name)).toHaveAttribute('aria-selected', 'true');
      await expect(page.locator('[role="tabpanel"] [aria-busy="true"]')).toHaveCount(0);
    }
    // Each drag starts once Health's two neighbours exist: under reduce they are rendered, never shown.
    await waitForNeighbours(page, ['overview', 'care']);
    const box = await profilePane(page).boundingBox();
    if (!box) throw new Error('the tab panel has no box');
    const x0 = 340;
    // A start where no ignored element lies (a button or a link is fine; a field, a dialog or a scroller is not).
    const y = await page.evaluate((x) => {
      const panel = document.querySelector<HTMLElement>('[role="tabpanel"]');
      if (!panel) throw new Error('no tab panel');
      const ignored =
        'dialog, [popover], input, textarea, select, [contenteditable], .copyable, [data-noswipe]';
      for (
        let yy = Math.max(panel.getBoundingClientRect().top + 40, 120);
        yy < innerHeight - 80;
        yy += 12
      ) {
        const hit = document.elementFromPoint(x, yy);
        if (!hit || !panel.contains(hit) || hit.closest(ignored)) continue;
        let sideways = false;
        for (let el: Element | null = hit; el && el !== panel; el = el.parentElement)
          if (el.scrollWidth > el.clientWidth) sideways = true;
        if (!sideways) return yy;
      }
      throw new Error('no free start point');
    }, x0);

    const frames = () =>
      page.evaluate(
        () =>
          new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => r()))),
      );
    const state = () =>
      page.evaluate(() => {
        const el = document.querySelector<HTMLElement>('[role="tabpanel"]');
        return {
          transform: el ? getComputedStyle(el).transform : 'missing',
          inline: el?.style.transform ?? 'missing',
          ghosts: document.querySelectorAll('.tabpane.ghost').length,
          shown: [...document.querySelectorAll<HTMLElement>('.tabpane.neighbour')]
            .filter((n) => getComputedStyle(n).visibility !== 'hidden')
            .map((n) => n.dataset.tab ?? ''),
        };
      });
    /**
     * A drag by `fraction` of the pane's width to the left, in 6 moves `step` ms apart, read before the up. A
     * slow drag (100 ms a move) is no fling; a quick one (16 ms) is (M3-1: 0.45 px/ms with 24 px or more).
     */
    const drag = async (fraction: number, step: number) => {
      let t = 5000;
      await touch(page, 'pointerdown', x0, y, t);
      for (let i = 1; i <= 6; i++) {
        t += step;
        await touch(page, 'pointermove', x0 - (box.width * fraction * i) / 6, y, t);
      }
      await frames();
      const during = await state();
      expect(during.transform, `${fraction}: the pane does not move`).toBe('none');
      expect(during.ghosts, `${fraction}: no skeleton`).toBe(0);
      expect(during.shown, `${fraction}: every neighbour keeps visibility hidden`).toEqual([]);
      await touch(page, 'pointerup', x0 - box.width * fraction, y, t);
    };

    await watch(page);

    // Under the threshold: nothing happens, now or later.
    await drag(0.15, 100);
    await frames();
    expect(await state(), 'under the threshold: still and untouched').toEqual({
      transform: 'none',
      inline: '',
      ghosts: 0,
      shown: [],
    });
    await expect(tab('Health')).toHaveAttribute('aria-selected', 'true');

    // Past it: the tab changes, the page never moved, and the Care neighbour is promoted, not remounted. The
    // marker is a property, set before the drag, so it is the same element if it is still there.
    await neighbour(page, 'care').evaluate((el) => {
      (el as Element & { __marker?: boolean }).__marker = true;
    });
    await drag(0.4, 16);
    await expect(tab('Care')).toHaveAttribute('aria-selected', 'true');
    await frames();
    expect(await state(), 'after the change: still and untouched').toEqual({
      transform: 'none',
      inline: '',
      ghosts: 0,
      shown: [],
    });
    expect(
      await profilePane(page).evaluate((el) => (el as Element & { __marker?: boolean }).__marker),
      'the selected pane is the element that was the Care neighbour',
    ).toBe(true);
    expect(await verdict(page), 'a swipe under reduce: only opacity animates').toEqual([]);
  } finally {
    await context.close();
  }
});
