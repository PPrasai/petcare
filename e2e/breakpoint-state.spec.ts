import { expect, test } from '@playwright/test';
import type { Locator, Page } from '@playwright/test';
import { addPet, openDetails, signUp, waitSynced } from './support/app';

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
      await med.getByLabel('For').selectOption({ index: 1 });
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
      await dialog.getByLabel('Reason').selectOption({ label: 'Passed away' });
      return dialog;
    },
    kept: async (d) => {
      await expect(d.getByLabel('Reason')).toHaveValue('deceased');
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
  // The user goes back to the box to fix the message: focus is in the composer.
  await composer(page).click();
  await resize(page, PHONE);
  await expect(composer(page)).toHaveValue('Typed before resize');
  await expect(page.getByRole('alert').filter({ hasText: text })).toBeVisible();
  await expect(composer(page)).toBeFocused();
  await resize(page, WIDE);
  await expect(composer(page)).toHaveValue('Typed before resize');
  await expect(page.getByRole('alert').filter({ hasText: text })).toBeVisible();
  await expect(composer(page)).toBeFocused();
});

test('P1-1.6 Flow columns follow a fresh load: 820 -> 1280, sidebar collapsed, expanded', async ({
  page,
}) => {
  await page.setViewportSize({ width: PHONE, height: HEIGHT });
  await emergencyWithLink(page);
  const columns = () => page.locator('[data-flow] > .col').count();
  const toggle = () => page.locator('#sidebar').getByRole('button', { name: /sidebar$/ });
  const steps: Array<[string, string | null, () => Promise<void>]> = [
    ['1280 wide', null, () => resize(page, WIDE)],
    ['collapsed', 'collapsed', () => toggle().click()],
    ['expanded', 'expanded', () => toggle().click()],
  ];
  // One continuous mount: no reload between the steps.
  expect(await columns()).toBe(0);
  const seen: number[] = [];
  for (const [, , act] of steps) {
    await act();
    await page.waitForTimeout(400);
    seen.push(await columns());
  }
  // Then a fresh load at the same width and sidebar state gives the same count after each step.
  for (const [i, [name, stored]] of steps.entries()) {
    await page.evaluate((v) => {
      if (v === null) localStorage.removeItem('pc:sidebar');
      else localStorage.setItem('pc:sidebar', v);
    }, stored);
    await page.reload();
    await expect(page.getByTestId('emergency-link')).toBeVisible();
    await page.waitForTimeout(400);
    expect(seen[i], name).toBe(await columns());
  }
  expect(seen.some((n) => n > 0)).toBe(true);
});
