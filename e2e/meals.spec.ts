import { expect, test } from './support/test';
import type { Locator, Page } from './support/test';
import { addPet, createInvite, signUp, uniqueEmail, waitSynced } from './support/app';
import { appBaseURL } from './support/base-url';
import { outboxRows, pick } from './support/controls';
import { pane } from './support/profile';
import { petIds, pull as reload, push, uuid7 } from './support/lists';
import type { Seed } from './support/lists';

// INC-petcare-002 (meals): presets you can add, a lasting "last fed" sign, a meals list in Feeding, edit and delete.
// Written from INC-petcare-002 section 2 and 3 and the frozen acceptance items, before the product code (tests ahead).
// Phone tests run at 390 x 844 with touch, wide ones at 1280 x 800; locale en-US, account time zone UTC.
// Times that the text depends on come from the page clock, as each item's `given` says.
test.use({
  timezoneId: 'UTC',
  locale: 'en-US',
  viewport: { width: 390, height: 844 },
  hasTouch: true,
});

const PHONE = { width: 390, height: 844 };
const TABLET = { width: 820, height: 1180 };
const WIDE = { width: 1280, height: 800 };

/** An instant on Thursday 17 December 2026 (or the given day), UTC, which is the account's time zone. */
const at = (time: string, day = '2026-12-17') =>
  new Date(`${day}T${time.length === 5 ? `${time}:00` : time}Z`);
const iso = (time: string, day = '2026-12-17') => at(time, day).toISOString();

type Amount = [number, string];
const amountFields = (amount?: Amount) =>
  amount ? { quantity: amount[0], quantityUnit: amount[1] } : {};
const mealLog = (petId: string, occurredAt: string, food: string, amount?: Amount): Seed => ({
  type: 'careLog',
  fields: { petId, kind: 'meal', occurredAt, foodName: food, ...amountFields(amount) },
});
const presetRecord = (petId: string, food: string, amount?: Amount): Seed => ({
  type: 'mealPreset',
  fields: { petId, foodName: food, ...amountFields(amount) },
});

type Change = {
  type: string;
  id: string;
  householdId: string;
  version: number;
  deletedAt: string | null;
  data: Record<string, unknown>;
};
const serverChanges = async (page: Page): Promise<Change[]> =>
  (await (await page.request.get('/api/sync/pull')).json()).changes as Change[];
const live = async (page: Page, type: string): Promise<Change[]> =>
  (await serverChanges(page)).filter((c) => c.type === type && c.deletedAt === null);
const tombstones = async (page: Page, type: string): Promise<Change[]> =>
  (await serverChanges(page)).filter((c) => c.type === type && c.deletedAt !== null);
const byTime = (a: Change, b: Change) =>
  String(a.data.occurredAt).localeCompare(String(b.data.occurredAt));

// ---- the screens, found by role and name (INC-petcare-002 section 2.1 and 2.2 name each one) ----

const sheet = (page: Page) => page.getByRole('dialog', { name: 'Log something' });
// Rule NB-E2E: the profile's content is read from the selected panel, never from a hidden neighbour tab.
const feeding = (page: Page) => pane(page).locator(".card[data-area='feeding']");
const toast = (page: Page, text: string | RegExp) =>
  page.locator('.toast').filter({ hasText: text });
const presetButtons = (page: Page) => sheet(page).getByTestId('meal-preset');
const presetRows = (page: Page) => feeding(page).getByTestId('meal-preset-row');
const lastFed = (food: string, when = 'Today, 8:10 AM', who = 'You') =>
  `Last fed: ${when} · ${food} · ${who}`;

/** The Undo toast stays five seconds; the page clock ends the hold at once (as lists-short.spec.ts). */
const toastGone = async (page: Page) => {
  await expect(page.locator('.toast')).toBeVisible();
  await page.mouse.move(0, 0);
  await page.evaluate(() => new Promise((resolve) => setTimeout(resolve, 0)));
  await page.clock.fastForward(6_000);
  await expect(page.locator('.toast')).toHaveCount(0);
};

/** The phone's bottom bar has no Household or Sync activity: More lists them (one row each). */
const openFromMore = async (page: Page, row: RegExp) => {
  await page
    .getByRole('navigation', { name: 'Main' })
    .getByRole('link', { name: 'More', exact: true })
    .click();
  await page.getByRole('link', { name: row }).click();
};

/** Signs up with the page clock at `time`, adds the pets and waits until they are on the server. */
async function start(page: Page, label: string, pets: string[], time?: Date) {
  await page.clock.install(time ? { time } : undefined);
  await signUp(page, label);
  for (const name of pets) await addPet(page, name);
  await waitSynced(page);
  return petIds(page);
}

/** Opens a pet's Care tab from Home (a row opens it on a phone; from 860 px it sits beside the list). */
async function openCare(page: Page, pet = 'Momo') {
  await page.getByRole('link', { name: 'Home', exact: true }).first().click();
  await page.getByTestId('pet-row').filter({ hasText: pet }).first().click();
  await page.getByRole('tab', { name: 'Care' }).click();
  await expect(feeding(page)).toBeVisible();
}

/** The Log button, then Meal, for the account's only pet. */
async function openMeal(page: Page, pet = 'Momo') {
  await page.getByTestId('log-open').filter({ visible: true }).click();
  await sheet(page).getByRole('button', { name: 'Meal', exact: true }).first().click();
  await expect(sheet(page).getByRole('heading', { name: `Meal for ${pet}` })).toBeVisible();
}

/** From a pet's Care tab: its "Log a meal for" button (the way to a given pet's form when there are two). */
async function openMealFromCare(page: Page, pet: string) {
  await page.getByRole('button', { name: `Log a meal for ${pet}` }).click();
  await expect(sheet(page).getByRole('heading', { name: `Meal for ${pet}` })).toBeVisible();
}

/** Fills the meal form and saves. The sheet closes unless a repeat ask comes first. */
async function fillMeal(
  page: Page,
  food: string,
  amount?: Amount,
  options: { remember?: boolean } = {},
) {
  const form = sheet(page);
  await form.getByLabel('Food').fill(food);
  if (amount) {
    await pick(page, 'Unit', new RegExp(`^${amount[1]}(es|s)?$`));
    await form.getByLabel('Quantity').fill(String(amount[0]));
  }
  if (options.remember !== undefined) {
    const chip = form.getByRole('button', { name: 'Remember as a preset' });
    const pressed = (await chip.getAttribute('aria-pressed')) === 'true';
    if (pressed !== options.remember) {
      await chip.click();
      await expect(chip).toHaveAttribute('aria-pressed', String(options.remember));
    }
  }
  await form.getByRole('button', { name: 'Save meal' }).click();
}

/** The repeat ask: the element holding the question and its "Log another" button (INC-002 Q2 c). */
const askBox = (page: Page, text: string): Locator =>
  sheet(page)
    .getByText(text)
    .locator("xpath=ancestor-or-self::*[.//button[normalize-space()='Log another']][1]");

/** In Feeding: "Add a preset", fill, save. The editor is gone when the preset is saved. */
async function addPreset(page: Page, food: string, amount?: Amount) {
  const card = feeding(page);
  await card.getByRole('button', { name: /^Add a preset/ }).click();
  await card.getByLabel('Food').fill(food);
  if (amount) {
    await card.getByLabel('Quantity').fill(String(amount[0]));
    await pick(page, 'Unit', new RegExp(`^${amount[1]}(es|s)?$`));
  }
  await card.getByRole('button', { name: 'Save preset' }).click();
  await expect(card.getByLabel('Food')).toHaveCount(0);
}

const noBrokenText = (page: Page) =>
  expect(page.locator('body')).not.toContainText(/\bNaN\b|\bundefined\b/);

// ---------------------------------------------------------------------------------------------------------------

test('a meal with no amount is remembered as a preset, the toast says so, and the food-only preset logs with one tap', async ({
  page,
}) => {
  await start(page, 'nopreset', ['Momo']);

  // Chicken with no quantity, "Remember as a preset" pressed as it starts.
  await openMeal(page);
  await expect(sheet(page).getByRole('button', { name: 'Remember as a preset' })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await fillMeal(page, 'Chicken');
  await expect(toast(page, 'Logged a meal for Momo and saved it as a preset')).toBeVisible();
  await expect(sheet(page)).toHaveCount(0);

  // Rice 50 g with it turned off: the plain toast, and no Rice preset.
  await openMeal(page);
  await fillMeal(page, 'Rice', [50, 'g'], { remember: false });
  await expect(toast(page, /^Logged a meal for Momo(?! and saved)/)).toBeVisible();
  await expect(sheet(page)).toHaveCount(0);

  // Care, Feeding: the Chicken preset shows the food alone.
  await openCare(page);
  await expect(presetRows(page)).toHaveCount(1);
  await expect(presetRows(page).first()).toContainText('Chicken');
  await expect(presetRows(page).first()).not.toContainText(/\d/);
  await noBrokenText(page);

  // Thirty-one minutes later the Chicken preset logs with one tap, in Log, Meal.
  const now = await page.evaluate(() => Date.now());
  await page.clock.setSystemTime(new Date(now + 31 * 60_000));
  await openMeal(page);
  await expect(presetButtons(page)).toHaveCount(1);
  await expect(presetButtons(page).first()).toContainText('Chicken');
  await expect(presetButtons(page).first()).not.toContainText(/\d/);
  await noBrokenText(page);
  await presetButtons(page).first().click();
  await expect(sheet(page)).toHaveCount(0);
  await expect(toast(page, 'Logged Chicken for Momo')).toBeVisible();
  await noBrokenText(page);

  // The server holds three live meals and exactly one live preset, food only.
  await waitSynced(page);
  const meals = await live(page, 'careLog');
  expect(meals).toHaveLength(3);
  expect(meals.filter((m) => m.data.foodName === 'Chicken')).toHaveLength(2);
  for (const chicken of meals.filter((m) => m.data.foodName === 'Chicken')) {
    expect(chicken.data.quantity ?? null).toBeNull();
    expect(chicken.data.quantityUnit ?? null).toBeNull();
  }
  const rice = meals.find((m) => m.data.foodName === 'Rice');
  expect([rice?.data.quantity, rice?.data.quantityUnit]).toEqual([50, 'g']);
  const presets = await live(page, 'mealPreset');
  expect(presets).toHaveLength(1);
  expect(presets[0]?.data.foodName).toBe('Chicken');
  expect(presets[0]?.data.quantity ?? null).toBeNull();
  expect(presets[0]?.data.quantityUnit ?? null).toBeNull();
});

test('Feeding adds a preset with its own button, refuses an empty or repeated one, and an amount can be emptied', async ({
  page,
}) => {
  await start(page, 'addpreset', ['Momo']);
  await openCare(page);
  const card = feeding(page);

  // Saving with Food empty shows the field message, focuses Food and writes nothing.
  await card.getByRole('button', { name: /^Add a preset/ }).click();
  await card.getByRole('button', { name: 'Save preset' }).click();
  await expect(card.getByText('Check this value.')).toBeVisible();
  await expect(card.getByLabel('Food')).toBeFocused();
  expect((await outboxRows(page)).filter((r) => r.type === 'mealPreset')).toEqual([]);

  // Kibble, 120 g, listed in Feeding and offered in Log, Meal.
  await card.getByLabel('Food').fill('Kibble');
  await card.getByLabel('Quantity').fill('120');
  await pick(page, 'Unit', /^g(es|s)?$/);
  await card.getByRole('button', { name: 'Save preset' }).click();
  await expect(card.getByLabel('Food')).toHaveCount(0);
  await expect(presetRows(page)).toHaveCount(1);
  await expect(presetRows(page).first()).toContainText('Kibble');
  await expect(presetRows(page).first()).toContainText('120 g');
  await page.getByRole('button', { name: 'Log a meal for Momo' }).click();
  await expect(presetButtons(page)).toHaveCount(1);
  await expect(presetButtons(page).first()).toContainText(/Kibble\s*120 g/);
  await page.keyboard.press('Escape');
  await expect(sheet(page)).toHaveCount(0);

  // The same preset again, with spaces and another case: refused, still one Kibble.
  await card.getByRole('button', { name: /^Add a preset/ }).click();
  await card.getByLabel('Food').fill(' kibble ');
  await card.getByLabel('Quantity').fill('120');
  await pick(page, 'Unit', /^g(es|s)?$/);
  await card.getByRole('button', { name: 'Save preset' }).click();
  await expect(card.getByText('This preset already exists')).toBeVisible();
  await expect(presetRows(page).filter({ hasText: /kibble/i })).toHaveCount(1);

  // Treats with no quantity is saved as food only.
  await card.getByLabel('Food').fill('Treats');
  await card.getByLabel('Quantity').fill('');
  await card.getByRole('button', { name: 'Save preset' }).click();
  await expect(card.getByLabel('Food')).toHaveCount(0);
  await expect(presetRows(page)).toHaveCount(2);
  await expect(presetRows(page).filter({ hasText: 'Treats' })).not.toContainText(/\d/);

  // Its editor opens with Quantity empty; Cancel closes it.
  await card.getByRole('button', { name: 'Edit the Treats preset' }).click();
  const treats = page.getByRole('form', { name: 'Edit the Treats preset' });
  await expect(treats.getByLabel('Quantity')).toHaveValue('');
  await treats.getByRole('button', { name: 'Cancel' }).click();
  await expect(treats).toHaveCount(0);

  // Emptying Kibble's Quantity leaves a preset with no amount text.
  await card.getByRole('button', { name: 'Edit the Kibble preset' }).click();
  const kibble = page.getByRole('form', { name: 'Edit the Kibble preset' });
  await kibble.getByLabel('Quantity').fill('');
  await kibble.getByRole('button', { name: 'Save preset' }).click();
  await expect(kibble).toHaveCount(0);
  await expect(presetRows(page).filter({ hasText: 'Kibble' })).toHaveCount(1);
  await expect(presetRows(page).filter({ hasText: 'Kibble' })).not.toContainText(/\d/);
  await noBrokenText(page);

  // After sync: two live presets, each with no quantity and no unit.
  await waitSynced(page);
  const presets = await live(page, 'mealPreset');
  expect(presets.map((p) => p.data.foodName).sort()).toEqual(['Kibble', 'Treats']);
  for (const preset of presets) {
    expect(preset.data.quantity ?? null).toBeNull();
    expect(preset.data.quantityUnit ?? null).toBeNull();
  }
});

test('the meal form shows four presets first and the rest behind More presets', async ({
  page,
}) => {
  await start(page, 'more', ['Momo']);
  await openCare(page);
  const names = ['A', 'B', 'C', 'D', 'E', 'F'];

  // Four presets or fewer: no "More presets" button.
  for (const name of names.slice(0, 4)) await addPreset(page, name, [100, 'g']);
  await expect(presetRows(page)).toHaveCount(4);
  await page.getByRole('button', { name: 'Log a meal for Momo' }).click();
  await expect(presetButtons(page)).toHaveCount(4);
  await expect(sheet(page).getByRole('button', { name: /^More presets/ })).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(sheet(page)).toHaveCount(0);

  // Six presets, A to F, F the most recently updated.
  for (const name of names.slice(4)) await addPreset(page, name, [100, 'g']);
  await expect(presetRows(page)).toHaveCount(6);
  await openMeal(page);
  await expect(presetButtons(page)).toHaveText([
    /^F\s*100 g/,
    /^E\s*100 g/,
    /^D\s*100 g/,
    /^C\s*100 g/,
  ]);
  const more = sheet(page).getByRole('button', { name: 'More presets (2)' });
  await expect(more).toBeVisible();

  // After it, all six in the same order and focus on B.
  await more.click();
  await expect(presetButtons(page)).toHaveText([
    /^F\s*100 g/,
    /^E\s*100 g/,
    /^D\s*100 g/,
    /^C\s*100 g/,
    /^B\s*100 g/,
    /^A\s*100 g/,
  ]);
  await expect(presetButtons(page).nth(4)).toBeFocused();

  // Tapping A logs it.
  await presetButtons(page).nth(5).click();
  await expect(sheet(page)).toHaveCount(0);
  await expect(toast(page, 'Logged A, 100 g for Momo')).toBeVisible();
});

test('a removed preset comes back with Undo', async ({ page }) => {
  await start(page, 'undopreset', ['Momo']);
  await openCare(page);
  await addPreset(page, 'Kibble', [120, 'g']);
  await expect(presetRows(page)).toHaveCount(1);
  await waitSynced(page);

  // Remove: the row leaves at once and the toast offers Undo.
  await feeding(page).getByRole('button', { name: 'Remove the Kibble preset' }).click();
  await expect(presetRows(page)).toHaveCount(0);
  await expect(toast(page, 'Deleted the Kibble preset')).toBeVisible();
  await page.locator('.toast').getByRole('button', { name: 'Undo' }).click();

  // After Undo it is back in Feeding and in Log, Meal.
  await expect(presetRows(page)).toHaveCount(1);
  await expect(presetRows(page).first()).toContainText('Kibble');
  await expect(presetRows(page).first()).toContainText('120 g');
  await page.getByRole('button', { name: 'Log a meal for Momo' }).click();
  await expect(presetButtons(page)).toHaveCount(1);
  await expect(presetButtons(page).first()).toContainText(/Kibble\s*120 g/);
  await page.keyboard.press('Escape');
  await expect(sheet(page)).toHaveCount(0);

  // Remove again and let the toast close: the server holds no live Kibble preset.
  await feeding(page).getByRole('button', { name: 'Remove the Kibble preset' }).click();
  await expect(presetRows(page)).toHaveCount(0);
  await toastGone(page);
  await waitSynced(page);
  expect(await live(page, 'mealPreset')).toEqual([]);
});

test('the meal form and Feeding show when the pet was last fed and tick the preset used', async ({
  page,
}) => {
  await start(page, 'lastfed', ['Momo', 'Pip'], at('08:10'));
  const pets = await petIds(page);
  await push(page, [
    presetRecord(pets.Momo as string, 'Kibble', [120, 'g']),
    presetRecord(pets.Momo as string, 'Chicken'),
  ]);
  await reload(page);
  await page.clock.setSystemTime(at('08:10'));

  // The Kibble preset logs at 08:10.
  await openCare(page, 'Momo');
  await openMealFromCare(page, 'Momo');
  await presetButtons(page).filter({ hasText: 'Kibble' }).click();
  await expect(sheet(page)).toHaveCount(0);
  await expect(toast(page, 'Logged Kibble, 120 g for Momo')).toBeVisible();
  await waitSynced(page);

  // Twenty minutes later Momo's form and Feeding both say when, what and who.
  await page.clock.setSystemTime(at('08:30'));
  await openMealFromCare(page, 'Momo');
  await expect(sheet(page)).toContainText(lastFed('Kibble, 120 g'));
  await expect(sheet(page).getByRole('button', { name: /last meal today$/ })).toHaveCount(1);
  await expect(sheet(page).getByRole('button', { name: /last meal today$/ })).toContainText(
    'Kibble',
  );
  await expect(presetButtons(page).filter({ hasText: 'Chicken' })).not.toHaveAccessibleName(
    /last meal today$/,
  );
  await page.keyboard.press('Escape');
  await expect(sheet(page)).toHaveCount(0);
  await expect(feeding(page)).toContainText(lastFed('Kibble, 120 g'));

  // Pip has no meals: nothing is ticked.
  await openCare(page, 'Pip');
  await openMealFromCare(page, 'Pip');
  await expect(sheet(page)).toContainText('No meals logged yet');
  await expect(sheet(page).getByRole('button', { name: /last meal today$/ })).toHaveCount(0);
});

test('the same food within 30 minutes asks Log another first', async ({ page }) => {
  await start(page, 'repeat', ['Momo'], at('08:10'));
  const pets = await petIds(page);
  await push(page, [presetRecord(pets.Momo as string, 'Kibble', [120, 'g'])]);
  await reload(page);

  // Kibble 120 g from its preset at 08:10.
  await page.clock.setSystemTime(at('08:10:00'));
  await openMeal(page);
  await presetButtons(page).filter({ hasText: 'Kibble' }).click();
  await expect(sheet(page)).toHaveCount(0);
  await expect(toast(page, 'Logged Kibble, 120 g for Momo')).toBeVisible();
  await waitSynced(page);

  // 08:30: tapping the preset asks, and Cancel writes nothing and keeps the sheet.
  await page.clock.setSystemTime(at('08:30:00'));
  await openMeal(page);
  await presetButtons(page).filter({ hasText: 'Kibble' }).click();
  const ask = askBox(page, 'You logged Kibble for Momo at 8:10 AM. Log another?');
  await expect(ask).toBeVisible();
  await expect(ask.getByRole('button', { name: 'Log another' })).toBeVisible();
  await expect(ask.getByRole('button', { name: 'Cancel', exact: true })).toBeVisible();
  await ask.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(sheet(page)).toBeVisible();
  await expect(
    sheet(page).getByText('You logged Kibble for Momo at 8:10 AM. Log another?'),
  ).toHaveCount(0);
  expect((await outboxRows(page)).filter((r) => r.type === 'careLog')).toEqual([]);

  // A different food logs at once.
  await fillMeal(page, 'Chicken');
  await expect(sheet(page)).toHaveCount(0);
  await expect(toast(page, /Logged a meal for Momo/)).toBeVisible();
  await waitSynced(page);

  // 08:41 is 31 minutes after the Kibble: it logs at once.
  await page.clock.setSystemTime(at('08:41:00'));
  await openMeal(page);
  await presetButtons(page).filter({ hasText: 'Kibble' }).click();
  await expect(sheet(page)).toHaveCount(0);
  await expect(toast(page, 'Logged Kibble, 120 g for Momo')).toBeVisible();
  await waitSynced(page);

  // The same food typed with spaces and another case asks, and "Log another" writes it.
  await page.clock.setSystemTime(at('08:41:30'));
  await openMeal(page);
  await fillMeal(page, ' kibble ');
  const again = askBox(page, 'You logged Kibble for Momo at 8:41 AM. Log another?');
  await expect(again).toBeVisible();
  await again.getByRole('button', { name: 'Log another' }).click();
  await expect(sheet(page)).toHaveCount(0);

  await waitSynced(page);
  const meals = (await live(page, 'careLog')).sort(byTime);
  expect(meals.map((m) => [m.data.foodName, String(m.data.occurredAt).slice(0, 16)])).toEqual([
    ['Kibble', '2026-12-17T08:10'],
    ['Chicken', '2026-12-17T08:30'],
    ['Kibble', '2026-12-17T08:41'],
    ['kibble', '2026-12-17T08:41'],
  ]);
});

test("Feeding lists today's and yesterday's meals newest first with See all", async ({ page }) => {
  const pets = await start(page, 'meals', ['Momo', 'Pip'], at('19:00'));
  const momo = pets.Momo as string;
  await push(page, [
    mealLog(momo, iso('08:10'), 'Eggs', [50, 'g']),
    mealLog(momo, iso('12:00'), 'Rice', [60, 'g']),
    mealLog(momo, iso('18:05'), 'Fish', [70, 'g']),
    mealLog(momo, iso('08:00', '2026-12-16'), 'Oats', [80, 'g']),
    mealLog(momo, iso('18:00', '2026-12-16'), 'Beef', [90, 'g']),
    mealLog(momo, iso('09:00', '2026-12-14'), 'Lamb', [40, 'g']),
  ]);
  await reload(page);

  const order = [
    /Today\s*·\s*3/,
    /Fish, 70 g/,
    /6:05 PM · You/,
    /Rice, 60 g/,
    /12:00 PM · You/,
    /Eggs, 50 g/,
    /8:10 AM · You/,
    /Yesterday\s*·\s*2/,
    /Beef, 90 g/,
    /6:00 PM · You/,
    /Oats, 80 g/,
    /8:00 AM · You/,
  ];
  // Newest first, today's group before yesterday's, with nothing to open first; Monday's meal is not here.
  const expectList = async () => {
    await openCare(page, 'Momo');
    // Settled (recipes/ui-checks-playwright.md#settled, DEF-071): both groups show their full counts,
    // so all five pushed meals have rendered before the text is read once.
    await expect(feeding(page)).toContainText(/Today\s*·\s*3/);
    await expect(feeding(page)).toContainText(/Yesterday\s*·\s*2/);
    const text = await feeding(page).innerText();
    const from = text.indexOf('Today');
    let rest = text.slice(from >= 0 ? from : 0);
    for (const part of order) {
      const found = part.exec(rest);
      expect(found, `${part} is in Feeding, in this order`).not.toBeNull();
      rest = rest.slice((found?.index ?? 0) + (found?.[0].length ?? 0));
    }
    await expect(feeding(page)).not.toContainText('Lamb');
  };
  await expectList();
  await page.setViewportSize(WIDE);
  await expectList();

  // See all opens the Done list for Momo, where Monday's meal is.
  await feeding(page)
    .getByRole('link', { name: /^See all/ })
    .click();
  await expect(page).toHaveURL(new RegExp(`/list\\?mode=done&pet=${momo}`));
  await expect(page.getByRole('button', { name: 'Momo', pressed: true })).toBeVisible();
  // Wide shows Upcoming and Done side by side; the Done switch is a phone control, read at 390.
  await page.setViewportSize(PHONE);
  await expect(page.getByRole('button', { name: 'Done', pressed: true })).toBeVisible();
  // The Done list opens only its newest group: Monday's meal is in "Earlier this week", one tap on.
  await page
    .locator('[data-area="done"]')
    .getByRole('heading', { name: /^Earlier this week/ })
    .click();
  await expect(page.locator('[data-area="done"]')).toContainText('Lamb, 40 g');
});

test("a new pet's Feeding says no meals yet and offers its actions", async ({ page }) => {
  await signUp(page, 'emptyfeeding');
  await addPet(page, 'Momo');
  await openCare(page);
  const card = feeding(page);
  await expect(card).toContainText('No meals logged yet');
  await expect(card).toContainText('No presets yet. Log a meal and it is remembered here.');
  await expect(card.getByRole('button', { name: /^Add a preset/ })).toBeVisible();
  await expect(card.getByRole('button', { name: 'Log a meal for Momo' })).toBeVisible();
  await expect(card.getByRole('heading', { name: 'Meals', exact: true })).toHaveCount(0);
  await expect(card.getByRole('link', { name: /See all/ })).toHaveCount(0);
  await expect(card.locator('ul, ol')).toHaveCount(0);
});

test('Feeding is one open card at every width', async ({ page }) => {
  const pets = await start(page, 'onecard', ['Momo'], at('09:00'));
  await push(page, [mealLog(pets.Momo as string, iso('08:10'), 'Kibble', [120, 'g'])]);
  await reload(page);
  for (const size of [PHONE, TABLET, WIDE]) {
    await page.setViewportSize(size);
    await openCare(page);
    const card = feeding(page);
    await expect(pane(page).locator(".card[data-area='feeding']")).toHaveCount(1);
    await expect(
      card.getByRole('heading', { level: 2, name: 'Feeding', exact: true }),
    ).toBeVisible();
    await expect(card.locator('details')).toHaveCount(0);
    await expect(card.locator('xpath=ancestor::details')).toHaveCount(0);
    await expect(card).toContainText(lastFed('Kibble, 120 g'));
    await expect(card).toContainText('Kibble, 120 g');
    await expect(card).toContainText('8:10 AM · You');
    await expect(page.locator('body')).not.toContainText('Optional. Presets for usual meals');
  }
});

test('the person who logged a meal edits its food, amount, unit and time', async ({ page }) => {
  const pets = await start(page, 'editmeal', ['Momo'], at('09:00'));
  await push(page, [mealLog(pets.Momo as string, iso('08:10'), 'Kibble', [120, 'g'])]);
  await reload(page);
  await openCare(page);
  const card = feeding(page);

  // Food empty, then quantity zero: each message shows, is focused, and nothing is written.
  await card.getByRole('button', { name: 'Edit the meal Kibble, 120 g at 8:10 AM' }).click();
  await card.getByLabel('Food').fill('');
  await card.getByRole('button', { name: 'Save meal' }).click();
  await expect(card.getByText('Add what Momo ate')).toBeVisible();
  await expect(card.getByLabel('Food')).toBeFocused();
  await card.getByLabel('Food').fill('Kibble');
  await card.getByLabel('Quantity').fill('0');
  await card.getByRole('button', { name: 'Save meal' }).click();
  await expect(card.getByText('Enter a quantity above zero')).toBeVisible();
  await expect(card.getByLabel('Quantity')).toBeFocused();
  expect((await outboxRows(page)).filter((r) => r.type === 'careLog')).toEqual([]);

  // Salmon, 90 g, 07:45.
  await card.getByLabel('Food').fill('Salmon');
  await card.getByLabel('Quantity').fill('90');
  await pick(page, 'Unit', /^g(es|s)?$/);
  await card.getByLabel('Time', { exact: true }).fill('07:45');
  await card.getByRole('button', { name: 'Save meal' }).click();
  await expect(toast(page, 'Saved Salmon, 90 g')).toBeVisible();
  await expect(card).toContainText('Salmon, 90 g');
  await expect(card).toContainText('7:45 AM · You');
  await expect(card).not.toContainText('Kibble');
  await expect(card).toContainText(lastFed('Salmon, 90 g', 'Today, 7:45 AM'));

  // Health, Recent activity shows the new meal and not the old one.
  await page.getByRole('tab', { name: 'Health' }).click();
  await expect(pane(page).getByText('Meal: Salmon, 90 g')).toBeVisible();
  await expect(pane(page).getByText('Kibble')).toHaveCount(0);

  // The server holds one live meal and the old one only as a tombstone.
  await waitSynced(page);
  const meals = await live(page, 'careLog');
  expect(meals).toHaveLength(1);
  expect(meals[0]?.data).toMatchObject({
    foodName: 'Salmon',
    quantity: 90,
    quantityUnit: 'g',
  });
  expect(String(meals[0]?.data.occurredAt).slice(0, 16)).toBe('2026-12-17T07:45');
  const dead = await tombstones(page, 'careLog');
  expect(dead.length).toBeGreaterThanOrEqual(1);
});

test('deleting a meal offers Undo and a kept delete is gone after a reload and on the server', async ({
  page,
}) => {
  const pets = await start(page, 'delmeal', ['Momo'], at('09:00'));
  const momo = pets.Momo as string;
  const [, kibbleId] = await push(page, [
    mealLog(momo, iso('07:00'), 'Chicken'),
    mealLog(momo, iso('08:10'), 'Kibble', [120, 'g']),
  ]);
  await reload(page);
  await openCare(page);
  const card = feeding(page);
  const editKibble = card.getByRole('button', { name: 'Edit the meal Kibble, 120 g at 8:10 AM' });

  // Delete: the row leaves, focus goes to Chicken's Edit, Last fed steps back, the toast offers Undo.
  await editKibble.click();
  await card.getByRole('button', { name: 'Delete meal' }).click();
  await expect(editKibble).toHaveCount(0);
  await expect(
    card.getByRole('button', { name: 'Edit the meal Chicken at 7:00 AM' }),
  ).toBeFocused();
  await expect(card).toContainText(lastFed('Chicken', 'Today, 7:00 AM'));
  await expect(toast(page, 'Deleted Kibble, 120 g (8:10 AM)')).toBeVisible();

  // Undo brings it back, in Feeding and in Last fed.
  await page.locator('.toast').getByRole('button', { name: 'Undo' }).click();
  await expect(editKibble).toBeVisible();
  await expect(card).toContainText(lastFed('Kibble, 120 g'));

  // Delete again, let the toast close, reload.
  await editKibble.click();
  await card.getByRole('button', { name: 'Delete meal' }).click();
  await expect(editKibble).toHaveCount(0);
  await toastGone(page);
  await waitSynced(page);
  await page.reload();
  await openCare(page);
  await expect(feeding(page)).not.toContainText('Kibble');
  await page.getByRole('tab', { name: 'Health' }).click();
  await expect(pane(page).getByText('Kibble')).toHaveCount(0);
  await page.goto(`/list?mode=done&pet=${momo}`);
  await expect(page.locator('[data-area="done"]')).toContainText('Chicken');
  await expect(page.locator('[data-area="done"]')).not.toContainText('Kibble');

  // The server holds it only as a tombstone.
  const kibble = (await serverChanges(page)).filter((c) => c.id === kibbleId);
  expect(kibble.length).toBeGreaterThanOrEqual(1);
  for (const c of kibble) expect(c.deletedAt).not.toBeNull();
  expect((await live(page, 'careLog')).map((m) => m.data.foodName)).toEqual(['Chicken']);
});

test('a meal edited and another deleted offline sync as one replacement and one delete', async ({
  page,
  context,
}) => {
  const pets = await start(page, 'offlinemeal', ['Momo'], at('13:00'));
  const [kibbleId, chickenId] = await push(page, [
    mealLog(pets.Momo as string, iso('08:10'), 'Kibble', [120, 'g']),
    mealLog(pets.Momo as string, iso('12:00'), 'Chicken'),
  ]);
  await reload(page);
  await openCare(page);
  const card = feeding(page);
  await expect(card).toContainText('Kibble, 120 g');
  await expect(card).toContainText('Chicken');

  await context.setOffline(true);
  await page.evaluate(() => window.dispatchEvent(new Event('offline')));

  // Kibble to 100 g, Chicken deleted.
  await card.getByRole('button', { name: 'Edit the meal Kibble, 120 g at 8:10 AM' }).click();
  await card.getByLabel('Quantity').fill('100');
  await card.getByRole('button', { name: 'Save meal' }).click();
  await expect(card).toContainText('Kibble, 100 g');
  await card.getByRole('button', { name: 'Edit the meal Chicken at 12:00 PM' }).click();
  await card.getByRole('button', { name: 'Delete meal' }).click();
  await expect(card).not.toContainText('Chicken');
  await expect(card).not.toContainText('Kibble, 120 g');

  // Changes wait: one create and two deletes, in the outbox and on the sync indicator.
  await expect
    .poll(async () => (await outboxRows(page)).map((r) => `${r.type}:${r.op}`).sort())
    .toEqual(['careLog:create', 'careLog:delete', 'careLog:delete']);
  await expect(page.getByTestId('pending-count').first()).toHaveAttribute('data-count', /^[1-9]/);

  // Back online: nothing is waiting, no conflict, one live meal.
  await context.setOffline(false);
  await page.evaluate(() => window.dispatchEvent(new Event('online')));
  await waitSynced(page);
  const { conflicts } = await (await page.request.get('/api/sync/pull')).json();
  expect(conflicts).toEqual([]);
  const meals = await live(page, 'careLog');
  expect(meals).toHaveLength(1);
  expect(meals[0]?.data).toMatchObject({ foodName: 'Kibble', quantity: 100, quantityUnit: 'g' });
  expect(String(meals[0]?.data.occurredAt).slice(0, 16)).toBe('2026-12-17T08:10');
  const dead = (await tombstones(page, 'careLog')).map((c) => c.id);
  expect(dead).toEqual(expect.arrayContaining([kibbleId, chickenId]));
  await openFromMore(page, /^Sync activity/);
  await expect(page.getByText('Nothing to review.')).toBeVisible();
});

// ---- AC-264: follows e2e/household.spec.ts::a conflict can be reviewed and its replaced value restored ----

const octet = () => Math.floor(Math.random() * 250) + 1;
async function signUpPlain(page: Page, label: string) {
  await page.context().setExtraHTTPHeaders({ 'x-forwarded-for': `198.53.${octet()}.${octet()}` });
  await page.goto('/sign-up');
  await page.getByLabel('Your name').fill(`${label} Person`);
  await page.getByLabel('Email').fill(uniqueEmail(label));
  await page.getByLabel('Password', { exact: true }).fill('correct-horse-battery');
  await page.getByLabel('Repeat password', { exact: true }).fill('correct-horse-battery');
  await page.getByRole('button', { name: 'Create account' }).click();
}

test("restoring a meal preset's amount conflict brings back the quantity and the unit together", async ({
  page,
  browser,
}) => {
  await signUp(page, 'presetconf');
  await addPet(page, 'Momo');
  await waitSynced(page);

  // A second member joins by invite.
  await openFromMore(page, /^Household/);
  await createInvite(page);
  const link = (await page.getByTestId('invite-link').textContent()) ?? '';
  const other = await browser.newContext({ baseURL: appBaseURL() });
  const mate = await other.newPage();
  await mate.goto(new URL(link).pathname + new URL(link).hash);
  await mate.getByRole('link', { name: 'Create your account' }).click();
  await signUpPlain(mate, 'mate');
  await mate.getByRole('button', { name: 'Check my invite' }).click();
  await mate.getByRole('button', { name: 'Join household' }).click();
  await expect(mate.getByRole('navigation', { name: 'Main' })).toBeVisible();
  await waitSynced(mate);

  const [pet] = await live(page, 'pet');
  if (!pet) throw new Error('the pet is not on the server');

  // Every raw push carries its own client time, in the past and increasing, so the order is the test's.
  let clientMs = Date.now() - 20 * 60_000;
  const tick = (seconds: number) => new Date((clientMs += seconds * 1000)).toISOString();
  const send = async (
    who: Page,
    op: 'create' | 'update',
    id: string,
    baseVersion: number,
    fields: Record<string, unknown>,
    clientTime: string,
  ) => {
    const res = await who.request.post('/api/sync/push', {
      headers: { origin: appBaseURL() },
      data: {
        clientId: crypto.randomUUID(),
        mutations: [
          {
            mutationId: crypto.randomUUID(),
            type: 'mealPreset',
            id,
            householdId: pet.householdId,
            op,
            baseVersion,
            fields,
            clientTime,
          },
        ],
      },
    });
    expect(res.status()).toBe(200);
  };
  const kibble = async (who: Page): Promise<Change> => {
    const found = (await live(who, 'mealPreset')).find((p) => p.data.foodName === 'Kibble');
    if (!found) throw new Error('Kibble is not on the server');
    return found;
  };

  // Kibble 120 g, synced on both devices.
  const presetId = uuid7();
  await send(
    page,
    'create',
    presetId,
    0,
    { petId: pet.id, foodName: 'Kibble', quantity: 120, quantityUnit: 'g' },
    tick(1),
  );
  await page.reload();
  await mate.reload();
  await waitSynced(mate);
  expect((await kibble(mate)).data).toMatchObject({ quantity: 120, quantityUnit: 'g' });

  // The pushes of the user's own app, to read the restore from.
  const restores: { fields: Record<string, unknown> }[] = [];
  page.on('request', (request) => {
    if (request.method() !== 'POST' || !request.url().endsWith('/api/sync/push')) return;
    const body = request.postDataJSON() as {
      mutations?: { type: string; op: string; fields: Record<string, unknown> }[];
    } | null;
    for (const m of body?.mutations ?? [])
      if (m.type === 'mealPreset' && m.op === 'update') restores.push(m);
  });

  const review = async () => {
    await openFromMore(page, /^Sync activity/);
    await page.getByRole('button', { name: 'Sync now' }).click();
  };
  const quantityCard = () =>
    page.getByRole('listitem').filter({ hasText: /mealPreset: quantity(?!Unit)/ });
  const unitCard = () => page.getByRole('listitem').filter({ hasText: /mealPreset: quantityUnit/ });
  const restoreAndCheck = async (expected: { quantity: number; quantityUnit: string }) => {
    restores.length = 0;
    await page
      .getByRole('button', { name: 'Restore the replaced value of quantity', exact: true })
      .click();
    await expect(page.getByText('Nothing to review.')).toBeVisible();
    await expect(
      page.getByRole('button', { name: 'Restore the replaced value of quantityUnit', exact: true }),
    ).toHaveCount(0);
    await waitSynced(page);
    // One update, holding the quantity and the unit together.
    expect(restores).toHaveLength(1);
    expect(restores[0]?.fields).toMatchObject(expected);
    expect((await kibble(page)).data).toMatchObject(expected);
  };

  // (1) 2 cup from the user, then 150 g from the member, both from the same base version.
  let base = await kibble(mate);
  await send(page, 'update', base.id, base.version, { quantity: 2, quantityUnit: 'cup' }, tick(1));
  await send(mate, 'update', base.id, base.version, { quantity: 150, quantityUnit: 'g' }, tick(60));
  await review();
  await expect(quantityCard()).toContainText('Kept: 150');
  await expect(quantityCard()).toContainText('Replaced: 2');
  await expect(unitCard()).toContainText('Kept: g');
  await expect(unitCard()).toContainText('Replaced: cup');
  await restoreAndCheck({ quantity: 2, quantityUnit: 'cup' });

  // (2) the same with the member clearing both over 2 cup.
  base = await kibble(mate);
  await send(mate, 'update', base.id, base.version, { quantity: 120, quantityUnit: 'g' }, tick(1));
  base = await kibble(mate);
  await send(page, 'update', base.id, base.version, { quantity: 2, quantityUnit: 'cup' }, tick(1));
  await send(
    mate,
    'update',
    base.id,
    base.version,
    { quantity: null, quantityUnit: null },
    tick(60),
  );
  await review();
  await expect(quantityCard()).toContainText('Replaced: 2');
  await expect(unitCard()).toContainText('Replaced: cup');
  await restoreAndCheck({ quantity: 2, quantityUnit: 'cup' });

  // (3) back at 120 g: the user changes only the quantity to 2, the member sends 150 cup from the older version.
  base = await kibble(mate);
  await send(mate, 'update', base.id, base.version, { quantity: 120, quantityUnit: 'g' }, tick(1));
  base = await kibble(mate);
  await send(page, 'update', base.id, base.version, { quantity: 2 }, tick(1));
  await send(
    mate,
    'update',
    base.id,
    base.version,
    { quantity: 150, quantityUnit: 'cup' },
    tick(60),
  );
  await review();
  await expect(quantityCard()).toContainText('Kept: 150');
  await expect(quantityCard()).toContainText('Replaced: 2');
  await expect(unitCard()).toContainText('Kept: cup');
  await expect(unitCard()).toContainText('Replaced: g');
  await restoreAndCheck({ quantity: 2, quantityUnit: 'g' });

  await other.close();
});
