import { expect, test } from './support/test';
import type { Locator, Page } from './support/test';
import { addPet, openDetails, signUp, waitSynced } from './support/app';
import { pickMany } from './support/controls';

// QA-58 (UQ-04, UQ-10), SPEC-petcare-003 5.9.1: layout stays put across 860 px. A dialog that is
// open when the width changes stays open, is the same DOM node and keeps its text and focus; after
// it closes, the shell matches the width and focus is not on body. The S-33 composer keeps its text
// and error, and `Flow` follows the content column.

const WIDE = 1280;
const PHONE = 820;
const HEIGHT = 900;

const resize = async (page: Page, width: number) => {
  await page.setViewportSize({ width, height: HEIGHT });
  await page.waitForFunction((w) => window.innerWidth === w, width);
  // Two frames: the media change, the observers and the focus rule all run by then.
  await page.evaluate(
    () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => r(null)))),
  );
};

const sidebarPresent = (page: Page) => page.locator('.app[data-sidebar]').count();
const focusIsBody = (page: Page) =>
  page.evaluate(() => document.activeElement === document.body || document.activeElement === null);
const mark = (dialog: Locator) =>
  dialog.evaluate((el) => {
    (el as unknown as { __kept: number }).__kept = 42;
  });
const stillSame = (dialog: Locator) =>
  dialog.evaluate((el) => (el as unknown as { __kept?: number }).__kept === 42);
const focusInside = (dialog: Locator) =>
  dialog.evaluate((el) => el.contains(document.activeElement));

interface Case {
  name: string;
  /** Sets the page up and opens the dialog; returns it. */
  open: (page: Page) => Promise<Locator>;
  /** Types into it (a no-op for a dialog with nothing to type). */
  type?: (dialog: Locator) => Promise<void>;
  /** Asserts the typed state is still there. */
  kept?: (dialog: Locator) => Promise<void>;
  /** Asserts the dialog's markup still has its styles at this width (DEF-015). */
  laidOut?: (dialog: Locator) => Promise<void>;
  /** A form-stack sheet with a typed draft asks before it closes (S2-5): the button that confirms the discard. */
  discard?: string;
}

const profile = async (page: Page) => {
  await signUp(page, 'bp');
  await addPet(page, 'Momo');
};
const healthTab = async (page: Page) => {
  await profile(page);
  await page.getByRole('tab', { name: 'Health' }).click();
};

const CASES: Case[] = [
  {
    name: 'Add medication with a name typed',
    open: async (page) => {
      await healthTab(page);
      await page.getByRole('button', { name: 'Add a medication' }).first().click();
      const dialog = page.getByRole('dialog', { name: 'Add medication' });
      await expect(dialog).toBeVisible();
      return dialog;
    },
    type: (d) => d.getByLabel('Medication', { exact: true }).fill('Ear drops'),
    kept: (d) => expect(d.getByLabel('Medication', { exact: true })).toHaveValue('Ear drops'),
    discard: 'Discard',
  },
  {
    name: 'the Log sheet with a note typed',
    open: async (page) => {
      await profile(page);
      await page.getByTestId('log-open').filter({ visible: true }).click();
      const dialog = page.getByRole('dialog', { name: 'Log something' });
      await expect(dialog).toBeVisible();
      await dialog.getByRole('button', { name: 'Note', exact: true }).first().click();
      return dialog;
    },
    type: (d) => d.getByLabel('Note', { exact: true }).fill('Typed before resize'),
    kept: (d) => expect(d.getByLabel('Note', { exact: true })).toHaveValue('Typed before resize'),
    // Opened wide, the sheet keeps the rail of kinds while it is open (the tier is frozen). Below
    // 860 px the rail must stay a column beside the form, not run its buttons together in a row.
    laidOut: async (d) => {
      const rail = d.locator('.kinds');
      if ((await rail.count()) === 0) return;
      await expect(d.locator('.logwide')).toHaveCSS('display', 'grid');
      await expect(rail).toHaveCSS('flex-direction', 'column');
    },
  },
  {
    name: 'End today after Mark resolved',
    open: async (page) => {
      await healthTab(page);
      await page.getByRole('button', { name: 'Add a condition' }).first().click();
      await page.getByLabel('Condition name').fill('Ear infection');
      await page.getByRole('button', { name: 'Add condition' }).click();
      await expect(page.getByRole('dialog', { name: 'Add condition' })).toBeHidden();
      await page.getByRole('button', { name: 'Add a medication' }).first().click();
      const med = page.getByRole('dialog', { name: 'Add medication' });
      await med.getByLabel('Medication', { exact: true }).fill('Ear drops');
      await med.getByLabel('Time', { exact: true }).fill('09:00');
      await pickMany(page, 'For', ['Ear infection']);
      await med.getByRole('button', { name: 'Add medication' }).click();
      await expect(med).toBeHidden();
      await page.getByRole('button', { name: 'Mark resolved: Ear infection' }).first().click();
      const dialog = page.getByRole('dialog', { name: 'Ear infection is resolved' });
      await expect(dialog).toBeVisible();
      return dialog;
    },
  },
  {
    name: 'the archive dialog with Passed away chosen',
    open: async (page) => {
      await profile(page);
      await openDetails(page);
      await page.getByRole('button', { name: 'Archive pet' }).click();
      const dialog = page.getByRole('dialog', { name: 'Archive Momo?' });
      const passedAway = dialog
        .getByRole('group', { name: 'Reason', exact: true })
        .getByRole('button', { name: 'Passed away' });
      await passedAway.click();
      await expect(passedAway).toHaveAttribute('aria-pressed', 'true');
      return dialog;
    },
    kept: async (d) => {
      await expect(
        d
          .getByRole('group', { name: 'Reason', exact: true })
          .getByRole('button', { name: 'Passed away' }),
      ).toHaveAttribute('aria-pressed', 'true');
    },
  },
  {
    name: 'Edit details',
    open: async (page) => {
      await profile(page);
      await openDetails(page);
      await page.getByRole('button', { name: 'Edit details' }).first().click();
      const dialog = page.getByRole('dialog', { name: /^Edit / });
      await expect(dialog).toBeVisible();
      return dialog;
    },
    type: (d) => d.getByLabel('Breed', { exact: false }).first().fill('Terrier typed'),
    kept: (d) =>
      expect(d.getByLabel('Breed', { exact: false }).first()).toHaveValue('Terrier typed'),
  },
];

/** The dialog stays open, is the same node, keeps its text, and has focus inside. */
async function expectKept(page: Page, dialog: Locator, c: Case) {
  await expect(dialog).toBeVisible();
  expect(await stillSame(dialog)).toBe(true);
  if (c.kept) await c.kept(dialog);
  if (c.laidOut) await c.laidOut(dialog);
  expect(await focusInside(dialog)).toBe(true);
}

async function afterClose(page: Page, width: number) {
  await expect(page.locator('dialog[open]')).toHaveCount(0);
  // The freeze releases on the close; the tier follows, and focus is not left on body.
  await expect
    .poll(() => sidebarPresent(page), { message: `sidebar at ${width}` })
    .toBe(width >= 860 ? 1 : 0);
  await expect.poll(() => focusIsBody(page)).toBe(false);
}

for (const c of CASES) {
  test(`P1-1.1 ${c.name}: 1280 -> 820 -> 1280, then closed`, async ({ page }) => {
    await page.setViewportSize({ width: WIDE, height: HEIGHT });
    const dialog = await c.open(page);
    await mark(dialog);
    await c.type?.(dialog);
    await resize(page, PHONE);
    await expectKept(page, dialog, c);
    await resize(page, WIDE);
    await expectKept(page, dialog, c);
    await page.keyboard.press('Escape');
    if (c.discard) await page.getByRole('button', { name: c.discard, exact: true }).click();
    await afterClose(page, WIDE);
  });

  test(`P1-1.1 ${c.name}: opened at 820 -> 1280, then closed`, async ({ page }) => {
    await page.setViewportSize({ width: PHONE, height: HEIGHT });
    const dialog = await c.open(page);
    await mark(dialog);
    await c.type?.(dialog);
    await resize(page, WIDE);
    await expectKept(page, dialog, c);
    await page.keyboard.press('Escape');
    if (c.discard) await page.getByRole('button', { name: c.discard, exact: true }).click();
    await afterClose(page, WIDE);
  });
}

/** An owner on /emergency with a card and a link, so the composer is there. */
async function emergencyWithLink(page: Page) {
  await signUp(page, 'bp-em');
  await addPet(page, 'Momo');
  await page.goto('/emergency');
  await page.getByRole('button', { name: 'Set up card' }).click();
  await page.getByLabel('My name', { exact: true }).check();
  await page.getByLabel('Name to show').fill('Sam Owner');
  await page.getByRole('button', { name: 'Save card' }).click();
  await expect(page.locator('.toast').filter({ hasText: 'Saved.' })).toBeVisible();
  await waitSynced(page);
  await page.getByRole('button', { name: 'Create link' }).click();
  await expect(page.getByTestId('emergency-link')).toBeVisible();
}

test('P1-1.1 the S-33 "Make a new link" confirm opened at 1280, resized to 820, then Cancel', async ({
  page,
}) => {
  await page.setViewportSize({ width: WIDE, height: HEIGHT });
  await emergencyWithLink(page);
  await page.getByRole('button', { name: 'Make a new link' }).click();
  const confirm = page.getByRole('dialog', { name: 'Make a new link?' });
  await expect(confirm).toBeVisible();
  await mark(confirm);
  await resize(page, PHONE);
  await expect(confirm).toBeVisible();
  expect(await stillSame(confirm)).toBe(true);
  // Frozen: the shell is still the wide one behind the dialog.
  expect(await sidebarPresent(page)).toBe(1);
  await confirm.getByRole('button', { name: 'Cancel' }).click();
  await expect(confirm).toBeHidden();
  await afterClose(page, PHONE);
});

const composer = (page: Page) => page.getByLabel('Leave a message for finders');

test('P1-1.5 the S-33 composer keeps its text across 1280 -> 820 -> 1280', async ({ page }) => {
  await page.setViewportSize({ width: WIDE, height: HEIGHT });
  await emergencyWithLink(page);
  await composer(page).fill('Typed before resize');
  await resize(page, PHONE);
  await expect(composer(page)).toHaveValue('Typed before resize');
  await expect(composer(page)).toBeFocused();
  await resize(page, WIDE);
  await expect(composer(page)).toHaveValue('Typed before resize');
  await expect(composer(page)).toBeFocused();
  expect(await focusIsBody(page)).toBe(false);
});

test('P1-1.5 the S-33 composer keeps its text and Post error across 1280 -> 820 -> 1280', async ({
  page,
}) => {
  await page.setViewportSize({ width: WIDE, height: HEIGHT });
  await emergencyWithLink(page);
  await page.route('**/api/emergency/*/notes', (route) =>
    route.fulfill({ status: 500, contentType: 'application/json', body: '{}' }),
  );
  await composer(page).fill('Typed before resize');
  await page.getByRole('button', { name: 'Post', exact: true }).click();
  const error = page.getByRole('alert').filter({ hasText: /./ });
  await expect(error.first()).toBeVisible();
  const text = (await error.first().textContent()) ?? '';
  // Focus went back to the box when the error showed (the error is about its text).
  await expect(composer(page)).toBeFocused();
  await resize(page, PHONE);
  await expect(composer(page)).toHaveValue('Typed before resize');
  await expect(page.getByRole('alert').filter({ hasText: text })).toBeVisible();
  await expect(composer(page)).toBeFocused();
  await resize(page, WIDE);
  await expect(composer(page)).toHaveValue('Typed before resize');
  await expect(page.getByRole('alert').filter({ hasText: text })).toBeVisible();
  await expect(composer(page)).toBeFocused();
});

/**
 * The column count once the layout has settled (no fixed sleep). A sidebar toggle animates
 * `grid-template-columns` for 0.18 s, and frames can pass before the content width crosses a tier,
 * so the proof is: no animation running, the sidebar track at `--sbw` (CI run 47614217417 read 3,
 * not 2), and then the same content width and column count for 5 frames in a row. The whole check
 * runs inside the page, one frame at a time (DEF-053: polling it from the test took two round trips
 * a frame, which under CPU throttle ran past the test timeout).
 */
async function stableColumns(page: Page): Promise<number> {
  const handle = await page.waitForFunction(
    () => {
      const w = window as unknown as { __flowSettle?: { key: string; same: number } };
      const app = document.querySelector('.app[data-sidebar]');
      if (app) {
        const style = getComputedStyle(app);
        const track = style.gridTemplateColumns.split(' ')[0];
        if (track !== style.getPropertyValue('--sbw').trim()) {
          w.__flowSettle = undefined;
          return false;
        }
      }
      const moving = (a: Animation) =>
        a.playState === 'running' && a.effect?.getTiming().iterations !== Infinity;
      if (document.getAnimations().some(moving)) {
        w.__flowSettle = undefined;
        return false;
      }
      const count = document.querySelectorAll('[data-flow] > .col').length;
      const key = `${document.getElementById('content')?.clientWidth ?? 0}:${count}`;
      const prev = w.__flowSettle;
      w.__flowSettle = { key, same: prev && prev.key === key ? prev.same + 1 : 0 };
      if (w.__flowSettle.same < 5) return false;
      w.__flowSettle = undefined;
      return count + 1;
    },
    undefined,
    { polling: 'raf' },
  );
  // `count + 1` keeps a settled count of 0 truthy for waitForFunction.
  return ((await handle.jsonValue()) as number) - 1;
}

/**
 * One continuous mount: 820 -> `width` -> sidebar collapsed/expanded by its button; then a fresh load
 * at the same width and sidebar state must give the same count after each step.
 */
async function columnsFollowAFreshLoad(page: Page, width: number): Promise<number[]> {
  await page.setViewportSize({ width: PHONE, height: HEIGHT });
  await emergencyWithLink(page);
  const toggle = () => page.locator('#sidebar').getByRole('button', { name: /sidebar$/ });
  const steps: Array<[string, string | null, () => Promise<void>]> = [
    [`${width} wide`, null, () => resize(page, width)],
    ['toggled once', 'toggled', () => toggle().click()],
    ['toggled twice', 'toggled', () => toggle().click()],
  ];
  expect(await stableColumns(page)).toBe(0);
  const seen: number[] = [];
  const states: Array<string | null> = [];
  for (const [, , act] of steps) {
    await act();
    seen.push(await stableColumns(page));
    // The stored choice is what the button wrote: read it, so the fresh load has the same state.
    states.push(await page.evaluate(() => localStorage.getItem('pc:sidebar')));
  }
  for (const [i, [name]] of steps.entries()) {
    await page.evaluate((v) => {
      if (v === null) localStorage.removeItem('pc:sidebar');
      else localStorage.setItem('pc:sidebar', v);
    }, states[i] ?? null);
    await page.reload();
    await expect(page.getByTestId('emergency-link')).toBeVisible();
    expect(seen[i], name).toBe(await stableColumns(page));
  }
  return seen;
}

test('P1-1.6 Flow columns follow a fresh load: 820 -> 1280, sidebar collapsed, expanded', async ({
  page,
}) => {
  const seen = await columnsFollowAFreshLoad(page, WIDE);
  expect(seen.some((n) => n > 0)).toBe(true);
});

test('P1-1.6 at a width where the sidebar changes the column count (1180), counts follow a fresh load and differ', async ({
  page,
}) => {
  const seen = await columnsFollowAFreshLoad(page, 1180);
  // [default, once, twice]: the two toggled states must give different counts, or the check is empty.
  expect(seen[1], 'one toggle').not.toBe(seen[0]);
  expect(seen[2], 'two toggles').toBe(seen[0]);
});
