import { expect, test } from './support/test';
import type { Browser, ElementHandle, JSHandle, Locator, Page } from './support/test';
import { addPet, signUp } from './support/app';
import { appBaseURL } from './support/base-url';
import { contactDialog, openVaccinationForm, pickNew, pickerTrigger } from './support/controls';
import { enter } from './support/matrix';
import { SCREENS } from './support/screens';
import { settleAnimations, slowAnimations } from './support/motion';

// QA-77, SPEC-petcare-003 §5.12.2 M2-1, M2-2, M2-5, M2-8 (AC-192, AC-193, AC-196, AC-199). Written from the SPEC
// and the frozen items; red until pr4-05-overlays (Sheet, Dialog, the always-mounted dialogs, the form stack).
// A motion spec opts out of the `reduce` test default (WAVES §1.4). The exit is slowed with CDP
// `Animation.setPlaybackRate` (Chromium only) and nothing is clicked while it is slowed (the click that closes
// the overlay is the one that starts the exit). No sleep, retry or longer timeout (#settled).
test.use({ reducedMotion: 'no-preference' });
test.skip(({ browserName }) => browserName !== 'chromium', 'slowAnimations needs Chromium (CDP)');

const screen = (id: string) => {
  const found = SCREENS.find((s) => s.id === id);
  if (!found) throw new Error(`no screen state ${id}`);
  return found;
};
const LINK_SHEET = screen('S-28 link sheet');
const LINK_DIALOG = screen('S-33 link dialog');
const REUNION = screen('S-33 reunion dialog');

/** '240ms' and '0.24s' both read as milliseconds (WAVES §9 S-34..S-37 cold-read answer). */
const toMs = (value: string): number => {
  const v = value.trim();
  if (v.endsWith('ms')) return parseFloat(v);
  if (v.endsWith('s')) return parseFloat(v) * 1000;
  throw new Error(`not a duration: "${value}"`);
};

/** A new account on its own page at `width`, with the motion preference the spec asks for. */
async function account(
  browser: Browser,
  width: number,
  reducedMotion: 'reduce' | 'no-preference' = 'no-preference',
) {
  const context = await browser.newContext({
    viewport: { width, height: width < 860 ? 844 : 900 },
    reducedMotion,
    baseURL: appBaseURL(),
  });
  context.setDefaultTimeout(15_000);
  const page = await context.newPage();
  await signUp(page, 'm2');
  return { context, page };
}

/** The Health tab of the pet "Momo" of the account, with Add vaccination reachable. */
async function toHealth(page: Page) {
  await page.goto('/');
  await page.getByRole('link', { name: 'Momo' }).first().click();
  await page.getByRole('tab', { name: 'Health' }).click();
}

/** Turns the calendar feed off through the UI, so the link sheet opens again (as focus-return.spec.ts does). */
async function feedOff(page: Page) {
  await page.goto('/settings');
  await LINK_SHEET.ready(page);
  const sw = page.getByRole('switch', { name: 'Calendar feed' });
  await expect(sw).toBeEnabled();
  if ((await sw.getAttribute('aria-checked')) === 'true') {
    await sw.click();
    await page
      .getByRole('dialog', { name: 'Turn off the calendar feed?' })
      .getByRole('button', { name: 'Turn off calendar link' })
      .click();
    await expect(sw).toHaveAttribute('aria-checked', 'false');
  }
}

interface Kind {
  name: string;
  /** Opens the overlay and returns its (visible) dialog. */
  open: (page: Page, browser: Browser) => Promise<Locator>;
  /** The control that opened it: focus is on it during the exit. */
  opener: (page: Page) => Locator;
  /** The control named "Close" for this kind (a Dialog's is its dismissing button, WAVES §9 S-34). */
  closeButton: (dialog: Locator) => Locator;
  /** A sheet's body is gone after the exit; a confirmation's text is not asked about. */
  sheet: boolean;
}

const KINDS: Kind[] = [
  {
    // An add form: a bottom sheet below 860 px, a drawer from 860 px.
    name: 'drawer sheet (Add vaccination)',
    open: async (page) => {
      await toHealth(page);
      return openVaccinationForm(page);
    },
    opener: (page) => page.getByRole('button', { name: 'Add a vaccination' }),
    closeButton: (dialog) => dialog.getByRole('button', { name: 'Close' }),
    sheet: true,
  },
  {
    // A Sheet with variant="dialog": the calendar link sheet (WAVES §9 S-34 allows any; logged as a finding).
    name: 'dialog sheet (Calendar link)',
    open: async (page, browser) => {
      await feedOff(page);
      await enter(page, LINK_SHEET, browser);
      return page.getByRole('dialog', { name: 'Calendar' });
    },
    opener: (page) => page.getByRole('switch', { name: 'Calendar feed' }),
    closeButton: (dialog) => dialog.getByRole('button', { name: 'Close' }),
    sheet: true,
  },
  {
    // The S-33 "Make a new link?" confirmation (a dialog.modal).
    name: 'confirmation (Make a new link?)',
    open: async (page, browser) => {
      await enter(page, LINK_DIALOG, browser);
      return page.getByRole('dialog', { name: 'Make a new link?' });
    },
    opener: (page) => page.getByRole('button', { name: 'Make a new link' }),
    closeButton: (dialog) => dialog.getByRole('button', { name: 'Cancel' }),
    sheet: false,
  },
];

const HOW = ['Close', 'Escape', 'the backdrop'] as const;
type How = (typeof HOW)[number];

/** What a closed-but-leaving dialog shows to the page. Read from the dialog's own element, not by role. */
const during = (handle: ElementHandle<HTMLElement>) =>
  handle.evaluate((node) => {
    const el = node as HTMLDialogElement;
    const box = el.getBoundingClientRect();
    const centre = document.elementFromPoint(innerWidth / 2, innerHeight / 2);
    return {
      open: el.open,
      connected: el.isConnected,
      inert: el.inert,
      ariaHidden: el.getAttribute('aria-hidden'),
      display: getComputedStyle(el).display,
      pointerEvents: getComputedStyle(el).pointerEvents,
      text: el.textContent ?? '',
      centreInside: centre !== null && el.contains(centre),
      hasBox: box.width > 0 && box.height > 0,
    };
  });

/** Closes `dialog` the way `how` says. The exit is already slowed when this runs. */
async function close(page: Page, kind: Kind, dialog: Locator, how: How) {
  if (how === 'Close') await kind.closeButton(dialog).click();
  else if (how === 'Escape') await page.keyboard.press('Escape');
  // A press on the backdrop: the corner of the viewport is outside every sheet and dialog box.
  else await page.mouse.click(4, 4);
}

/**
 * Opens `kind`, closes it with `how` while the exit is slowed, and returns what the page saw during the exit
 * and after it.
 */
async function leaving(page: Page, browser: Browser, kind: Kind, how: How) {
  const dialog = await kind.open(page, browser);
  await expect(dialog).toBeVisible();
  await settleAnimations(page);
  const handle = (await dialog.elementHandle()) as ElementHandle<HTMLElement> | null;
  if (!handle) throw new Error('the dialog has no element');

  // After the dialog's animations settle, its transition durations equal the computed --dur-3 (M2-1).
  const measured = await handle.evaluate((el) => ({
    durations: getComputedStyle(el).transitionDuration.split(','),
    dur3: getComputedStyle(document.documentElement).getPropertyValue('--dur-3'),
  }));
  const dur3 = toMs(measured.dur3);
  expect(dur3, '--dur-3 under no-preference').toBeGreaterThan(0);
  for (const d of measured.durations) expect(toMs(d)).toBe(dur3);

  const textBefore = await handle.evaluate((el) => el.textContent ?? '');
  expect(textBefore.trim().length, 'the open dialog has text').toBeGreaterThan(0);

  const restore = await slowAnimations(page);
  try {
    await close(page, kind, dialog, how);
    // "dialog[open] count is 0 at once": a closing dialog has no [open] (SPEC-003 §5.12.2).
    await expect(page.locator('dialog[open]')).toHaveCount(0);
    const now = await during(handle);
    // Focus is on the opener while the exit still runs.
    const exit = {
      during: now,
      focusOnOpener: await kind.opener(page).evaluate((el) => el === document.activeElement),
    };
    // The exit ends (its animation, or the 10 x --dur-3 cap, WAVES §9 S-37): wait for the state, not for a time.
    await expect
      .poll(() => handle.evaluate((el) => getComputedStyle(el).display), { timeout: 10_000 })
      .toBe('none');
    const after = await handle.evaluate((el) => ({
      display: getComputedStyle(el).display,
      text: (el.textContent ?? '').trim(),
    }));
    return { handle, textBefore, exit, after };
  } finally {
    await restore();
  }
}

test('M2-1: closing a sheet or dialog leaves with an exit while focus is on the opener', async ({
  browser,
}) => {
  test.setTimeout(600_000);
  for (const width of [390, 1280]) {
    const { context, page } = await account(browser, width);
    try {
      // The pet and the S-33 states' own session steps are made by `enter`; the vaccination form needs the pet.
      await enter(page, LINK_DIALOG, browser);
      for (const kind of KINDS) {
        for (const how of HOW) {
          await test.step(`${width}px, ${kind.name}, closed by ${how}`, async () => {
            const seen = await leaving(page, browser, kind, how);
            expect(seen.exit.during.open, 'no [open] while leaving').toBe(false);
            expect(seen.exit.during.inert, 'inert while leaving').toBe(true);
            expect(seen.exit.during.ariaHidden).toBe('true');
            expect(seen.exit.during.display, 'still displayed during the exit').not.toBe('none');
            expect(seen.exit.during.text, 'its text is still there').toBe(seen.textBefore);
            expect(seen.exit.focusOnOpener, 'focus is on the opener during the exit').toBe(true);
            expect(seen.after.display).toBe('none');
            if (kind.sheet) expect(seen.after.text, 'a sheet body is gone').toBe('');
          });
        }
      }
    } finally {
      await context.close();
    }
  }
});

test('M2-2: a closing dialog takes no pointer events', async ({ browser }) => {
  test.setTimeout(300_000);
  const { context, page } = await account(browser, 1280);
  try {
    await enter(page, LINK_DIALOG, browser);
    for (const kind of KINDS.filter((k) => !k.sheet || k.name.startsWith('dialog sheet'))) {
      await test.step(kind.name, async () => {
        const seen = await leaving(page, browser, kind, 'Escape');
        expect(seen.exit.during.display).not.toBe('none');
        expect(seen.exit.during.pointerEvents).toBe('none');
        // The backdrop's centre is the viewport's centre: the page below answers there, not the dialog.
        expect(seen.exit.during.centreInside).toBe(false);
      });
    }
  } finally {
    await context.close();
  }
});

test('M2-5: the confirmation and the reunion dialog stay one node and keep their text while leaving', async ({
  browser,
}) => {
  test.setTimeout(300_000);
  const { context, page } = await account(browser, 390);
  try {
    const sameNode = (a: JSHandle, b: JSHandle) =>
      page.evaluate(([x, y]) => x === y, [a, b] as const);

    await test.step('the found-pet confirmation: open, close, open', async () => {
      const confirmation = KINDS[2];
      if (!confirmation) throw new Error('no confirmation kind');
      const seen = await leaving(page, browser, confirmation, 'Close');
      const modals = page.locator('dialog.modal').filter({ hasText: 'Make a new link?' });
      // While it left, its text was the one it opened with (the product keeps the last `confirming`).
      expect(seen.exit.during.text).toBe(seen.textBefore);
      expect(seen.exit.during.text).toContain('Make a new link?');
      await expect(modals).toHaveCount(1);
      // No navigation between: the opener of the same page opens the same node again.
      await page.getByRole('button', { name: 'Make a new link' }).click();
      const again = page.getByRole('dialog', { name: 'Make a new link?' });
      await expect(again).toBeVisible();
      await expect(modals).toHaveCount(1);
      const second = await again.elementHandle();
      if (!second) throw new Error('the reopened dialog has no element');
      expect(await sameNode(seen.handle, second), 'one dialog.modal node').toBe(true);
      await page.keyboard.press('Escape');
      await expect(page.locator('dialog[open]')).toHaveCount(0);
    });

    await test.step('the reunion dialog: open, close, open', async () => {
      await enter(page, REUNION, browser);
      const dialog = page.getByRole('dialog', { name: 'Momo is home!' });
      await expect(dialog).toBeVisible();
      await settleAnimations(page);
      const first = (await dialog.elementHandle()) as ElementHandle<HTMLElement> | null;
      if (!first) throw new Error('the reunion dialog has no element');
      const textBefore = await first.evaluate((el) => el.textContent ?? '');
      const restore = await slowAnimations(page);
      try {
        await dialog.getByRole('button', { name: 'Keep this link' }).click();
        await expect(page.locator('dialog[open]')).toHaveCount(0);
        const now = await during(first);
        expect(now.text, 'the reunion text stays while it leaves').toBe(textBefore);
        await expect
          .poll(() => first.evaluate((el) => getComputedStyle(el).display), { timeout: 10_000 })
          .toBe('none');
      } finally {
        await restore();
      }
      const modals = page.locator('dialog.modal').filter({ hasText: 'Momo is home!' });
      await expect(modals).toHaveCount(1);
      // Lost mode is off now: mark lost again and turn it off, with no navigation (as the state's own steps do).
      await page.getByRole('button', { name: /^Mark .+ as lost$/ }).click();
      await page.getByLabel('Message for a finder').fill('Please call me');
      await page.getByRole('button', { name: 'Mark as lost', exact: true }).click();
      await settleAnimations(page);
      await page.getByRole('button', { name: 'Turn off lost mode' }).click();
      const again = page.getByRole('dialog', { name: 'Momo is home!' });
      await expect(again).toBeVisible();
      await expect(modals).toHaveCount(1);
      const second = await again.elementHandle();
      if (!second) throw new Error('the reopened reunion dialog has no element');
      expect(await sameNode(first, second), 'one dialog.modal node').toBe(true);
    });
  } finally {
    await context.close();
  }
});

/** A description of the focused element that two runs can compare (a node cannot cross contexts). */
const focused = (page: Page) =>
  page.evaluate(() => {
    const el = document.activeElement;
    if (!el || el === document.body) return 'body';
    return [
      el.tagName.toLowerCase(),
      el.getAttribute('aria-label') ?? (el.textContent ?? '').trim().slice(0, 40),
      el.hasAttribute('data-picker-trigger') ? 'picker-trigger' : '',
    ].join('|');
  });

/** Opens Add vaccination, the "Given by" picker's "+ Add new", and closes the nested contact form by Close. */
async function nestedClose(browser: Browser, reducedMotion: 'reduce' | 'no-preference') {
  const { context, page } = await account(browser, 1280, reducedMotion);
  try {
    await addPet(page, 'Momo');
    await toHealth(page);
    const lower = await openVaccinationForm(page);
    await pickNew(page, 'Given by', 'Dr Shah');
    const child = contactDialog(page);
    await expect(child).toBeVisible();
    await settleAnimations(page);
    const handle = (await child.elementHandle()) as ElementHandle<HTMLElement> | null;
    if (!handle) throw new Error('the nested form has no element');
    const textBefore = await handle.evaluate((el) => el.textContent ?? '');

    if (reducedMotion === 'reduce') {
      await child.getByRole('button', { name: 'Close' }).click();
      await expect(child).toBeHidden();
      await expect(lower).toBeVisible();
      return { active: await focused(page), exit: null as null | { text: string; open: boolean } };
    }
    const restore = await slowAnimations(page);
    try {
      await child.getByRole('button', { name: 'Close' }).click();
      // The nested dialog has no [open] and still shows its text; the lower form stays open.
      await expect(child).toBeHidden();
      await expect(lower).toBeVisible();
      const now = await during(handle);
      expect(now.open).toBe(false);
      expect(now.display).not.toBe('none');
      expect(now.text).toBe(textBefore);
      const active = await focused(page);
      // Then it leaves the DOM (the form stack drops the StackSheet on `onExited`).
      await expect
        .poll(() => handle.evaluate((el) => el.isConnected), { timeout: 10_000 })
        .toBe(false);
      await expect(lower).toBeVisible();
      await expect(pickerTrigger(page, 'Given by')).toBeVisible();
      return { active, exit: { text: now.text, open: now.open } };
    } finally {
      await restore();
    }
  } finally {
    await context.close();
  }
}

test('M2-8: a nested form leaves with an exit and focus lands as under reduce', async ({
  browser,
}) => {
  test.setTimeout(300_000);
  const reduced = await nestedClose(browser, 'reduce');
  const slowed = await nestedClose(browser, 'no-preference');
  expect(reduced.active).not.toBe('body');
  // The same element as under reduce (the "Given by" trigger), read while the exit is still running.
  expect(slowed.active).toBe(reduced.active);
});
