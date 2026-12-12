import { expect, test } from './support/test';
import type { Page } from './support/test';
import { addPet, signUp, waitSynced } from './support/app';
import { openPicker, pick, pickerTrigger, pickNew } from './support/controls';

// A real 1x1 PNG, so the server's content sniffing accepts it.
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
);

type Change = { id: string; type: string; deletedAt: string | null; data: Record<string, unknown> };
const pulled = async (page: Page, type: string): Promise<Change[]> => {
  const pull = await (await page.request.get('/api/sync/pull')).json();
  return pull.changes.filter((c: Change) => c.type === type && c.deletedAt === null);
};

const sheet = (page: Page) => page.getByRole('dialog', { name: 'Log something' });
const openSheet = async (page: Page) => {
  await page.getByTestId('log-open').click();
  await expect(sheet(page)).toBeVisible();
};
const toast = (page: Page, text: string) => page.locator('.toast').filter({ hasText: text });

// QA-27: one Log control and one sheet, nine kinds, and the sheet behaves as a modal dialog.
for (const [label, viewport] of [
  ['phone', { width: 390, height: 844 }],
  ['tablet', { width: 900, height: 720 }],
  ['desktop', { width: 1280, height: 720 }],
] as const) {
  test(`${label}: exactly one visible Log control that opens the sheet, which traps focus`, async ({
    page,
  }) => {
    await page.setViewportSize(viewport);
    await signUp(page, `log-${label}`);
    await addPet(page, 'Momo');

    await expect(page.getByTestId('log-open')).toHaveCount(1);
    await expect(page.getByTestId('log-open').filter({ visible: true })).toHaveCount(1);

    await openSheet(page);
    // The nine kinds in the mock's order, and nothing else: in the grid, and from 860 px also in
    // the rail (SPEC-petcare-004 S-09).
    const KINDS = [
      'Meal',
      'Walk',
      'Medication',
      'Grooming',
      'Weight',
      'Note',
      'Expense',
      'Vet visit',
      'Photo',
    ];
    await expect(sheet(page).locator('.types button')).toHaveText(KINDS);
    const rail = sheet(page).getByRole('navigation', { name: 'Kinds' });
    if (label === 'phone') await expect(rail).toHaveCount(0);
    else {
      await expect(rail.getByRole('button')).toHaveText(KINDS);
      await expect(rail.getByRole('button', { name: 'Meal' })).not.toHaveAttribute(
        'aria-current',
        'true',
      );
    }

    // Focus stays inside the dialog however far the user tabs.
    for (let i = 0; i < 12; i++) {
      await page.keyboard.press('Tab');
      expect(
        await sheet(page).evaluate(
          (d) => d.contains(document.activeElement) || document.activeElement === document.body,
        ),
        'focus left the dialog for the page behind it',
      ).toBe(true);
    }

    // A bottom sheet on a phone; from 860 px the wide dialog, centred (880 px, or the window less 48).
    const box = await sheet(page).locator('.sheet').boundingBox();
    expect(box).not.toBeNull();
    if (box && label === 'phone') {
      expect(Math.round(box.y + box.height)).toBe(viewport.height);
      expect(box.width).toBeGreaterThanOrEqual(viewport.width - 1);
    } else if (box) {
      expect(box.y).toBeGreaterThan(0);
      expect(box.y + box.height).toBeLessThan(viewport.height);
      expect(Math.abs(box.width - Math.min(880, viewport.width - 48))).toBeLessThanOrEqual(1);
      expect(Math.abs(box.x - (viewport.width - box.x - box.width))).toBeLessThanOrEqual(2);
    }

    // Escape closes it and focus goes back to the control that opened it.
    await page.keyboard.press('Escape');
    await expect(sheet(page)).toHaveCount(0);
    await expect(page.getByTestId('log-open')).toBeFocused();
  });
}

test('each kind writes the right record and offers a way back', async ({ page }) => {
  await signUp(page, 'log-kinds');
  await addPet(page, 'Momo');
  await waitSynced(page);

  // Weight: the stepper starts from a default and moves in steps of 0.1.
  await openSheet(page);
  await sheet(page).getByRole('button', { name: 'Weight', exact: true }).first().click();
  await expect(sheet(page).getByRole('heading', { name: 'Weight for Momo' })).toBeVisible();
  await sheet(page).getByRole('button', { name: 'Raise by 0.1' }).click();
  await sheet(page).getByRole('button', { name: 'Raise by 0.1' }).click();
  await sheet(page).getByRole('button', { name: 'Save weight' }).click();
  await expect(sheet(page)).toHaveCount(0);
  await expect(toast(page, 'Saved Momo’s weight')).toBeVisible();

  // Note: a quick phrase fills the text.
  await openSheet(page);
  await sheet(page).getByRole('button', { name: 'Note', exact: true }).first().click();
  await sheet(page).getByRole('button', { name: 'Limping' }).click();
  await sheet(page).getByRole('button', { name: 'Save note' }).click();
  await expect(toast(page, 'Note saved for Momo')).toBeVisible();

  // An empty note is refused with a message and the sheet stays open.
  await openSheet(page);
  await sheet(page).getByRole('button', { name: 'Note', exact: true }).first().click();
  await sheet(page).getByRole('button', { name: 'Save note' }).click();
  await expect(sheet(page).getByText('Write a short note first')).toBeVisible();
  // A phone goes Back to the grid; the desktop rail marks the kind it is on and has no Back.
  const back = sheet(page).getByRole('button', { name: 'Back' });
  if (await back.isVisible()) {
    await back.click();
    await expect(sheet(page).locator('.types button')).toHaveCount(9);
  } else {
    await expect(
      sheet(page).getByRole('navigation', { name: 'Kinds' }).locator('[aria-current="true"]'),
    ).toHaveText('Note');
  }
  await page.keyboard.press('Escape');

  // Expense.
  await openSheet(page);
  await sheet(page).getByRole('button', { name: 'Expense', exact: true }).first().click();
  await sheet(page).getByLabel('Amount').fill('12.50');
  await sheet(page).getByRole('button', { name: 'Vet', exact: true }).click();
  await sheet(page).getByRole('button', { name: 'Save expense' }).click();
  await expect(sheet(page)).toHaveCount(0);

  // "More" shows the other five categories, so none is lost (PO-002 Q-12).
  await openSheet(page);
  await sheet(page).getByRole('button', { name: 'Expense', exact: true }).first().click();
  const more = sheet(page).getByRole('button', { name: 'More', exact: true });
  await expect(more).toHaveAttribute('aria-expanded', 'false');
  await more.click();
  await expect(more).toHaveAttribute('aria-expanded', 'true');
  const extra = sheet(page).getByRole('group', { name: 'More categories' });
  await expect(extra.getByRole('button')).toHaveText([
    'Supplies',
    'Medication',
    'Boarding',
    'Training',
    'Other',
  ]);
  await extra.getByRole('button', { name: 'Boarding' }).click();
  await sheet(page).getByLabel('Amount').fill('30');
  await sheet(page).getByRole('button', { name: 'Save expense' }).click();
  await expect(sheet(page)).toHaveCount(0);

  // Vet visit.
  await openSheet(page);
  await sheet(page).getByRole('button', { name: 'Vet visit', exact: true }).first().click();
  await sheet(page).getByLabel('Reason').fill('Annual check-up');
  await sheet(page).getByRole('button', { name: 'Save visit' }).click();
  await expect(toast(page, 'Vet visit added for Momo')).toBeVisible();

  // Meal: with a quantity and "Remember as a preset" (on by default) it also makes a preset.
  await openSheet(page);
  await sheet(page).getByRole('button', { name: 'Meal', exact: true }).first().click();
  await sheet(page).getByLabel('Food').fill('Salmon kibble');
  await sheet(page).getByLabel('Quantity').fill('300');
  await sheet(page).getByRole('button', { name: 'Save meal' }).click();
  await expect(toast(page, 'Logged a meal for Momo')).toBeVisible();

  // Walk: one tap on a length saves.
  await openSheet(page);
  await sheet(page).getByRole('button', { name: 'Walk', exact: true }).first().click();
  await sheet(page).getByRole('button', { name: '45 min' }).click();
  await expect(toast(page, 'Logged a 45 minute walk for Momo')).toBeVisible();

  // Grooming: nothing picked is refused; two tasks and a note save.
  await openSheet(page);
  await sheet(page).getByRole('button', { name: 'Grooming', exact: true }).first().click();
  await sheet(page).getByRole('button', { name: 'Save grooming' }).click();
  await expect(sheet(page).getByText('Pick at least one thing you did')).toBeVisible();
  await sheet(page).getByRole('button', { name: 'Bath', exact: true }).click();
  await sheet(page).getByRole('button', { name: 'Ears', exact: true }).click();
  await sheet(page).getByLabel('Note (optional)').fill('Used the oatmeal shampoo');
  await sheet(page).getByRole('button', { name: 'Save grooming' }).click();
  await expect(toast(page, 'Grooming logged for Momo.')).toBeVisible();

  // Medication with no matching task: only the log is written.
  await openSheet(page);
  await sheet(page).getByRole('button', { name: 'Medication', exact: true }).first().click();
  await sheet(page).getByRole('button', { name: 'Save medication' }).click();
  await expect(sheet(page).getByText('Add the medication name')).toBeVisible();
  await typeMedication(page, 'Fish oil');
  await sheet(page).getByRole('button', { name: 'Topical' }).click();
  await sheet(page).getByLabel('Dose (optional)').fill('1 tablet');
  await sheet(page).getByRole('button', { name: 'Save medication' }).click();
  await expect(toast(page, 'Logged Fish oil for Momo.')).toBeVisible();

  // Photo.
  await openSheet(page);
  await sheet(page).getByRole('button', { name: 'Photo', exact: true }).first().click();
  await sheet(page).getByLabel('Choose a photo').setInputFiles({
    name: 'momo.png',
    mimeType: 'image/png',
    buffer: PNG,
  });
  await expect(toast(page, 'New photo for Momo')).toBeVisible();

  await waitSynced(page);
  const weights = (await pulled(page, 'measurement')).filter((c) => c.data.kind === 'weight');
  expect(weights).toHaveLength(1);
  expect((await pulled(page, 'symptomEntry')).map((c) => c.data.description)).toEqual(['Limping']);
  const expenses = await pulled(page, 'expense');
  expect(expenses.map((e) => e.data.category).sort()).toEqual(['boarding', 'vet']);
  expect((await pulled(page, 'vetVisit')).map((c) => c.data.reason)).toEqual(['Annual check-up']);
  const documents = await pulled(page, 'document');
  expect(documents).toHaveLength(1);
  expect(documents[0]?.data.category).toBe('photo');

  const logs = await pulled(page, 'careLog');
  expect(logs.map((l) => l.data.kind).sort()).toEqual(['grooming', 'meal', 'medication', 'walk']);
  const byKind = (kind: string) => logs.find((l) => l.data.kind === kind)?.data;
  expect(byKind('meal')).toMatchObject({
    foodName: 'Salmon kibble',
    quantity: 300,
    quantityUnit: 'g',
  });
  expect(byKind('walk')).toMatchObject({ durationMin: 45 });
  expect(byKind('grooming')).toMatchObject({
    groomingTasks: ['bath', 'ears'],
    note: 'Used the oatmeal shampoo',
  });
  expect(byKind('medication')).toMatchObject({
    medicationName: 'Fish oil',
    route: 'topical',
    doseText: '1 tablet',
  });
  expect(byKind('medication')?.medicationId).toBeUndefined();
  expect((await pulled(page, 'mealPreset')).map((p) => p.data.foodName)).toEqual(['Salmon kibble']);
  expect(await pulled(page, 'medicationDose')).toHaveLength(0);

  // Recent activity on Health shows them, newest first, with who. On a phone it shows the newest 3
  // and "See all" opens the Done list, where all four are in the Today group.
  await page.getByRole('tab', { name: 'Health' }).click();
  const activity = page.getByTestId('activity-row');
  await expect(activity.first()).toContainText('Medication: Fish oil (Topical), 1 tablet');
  await expect(activity.first()).toContainText('You');
  const phone = (page.viewportSize()?.width ?? 1280) < 860;
  const rows = phone ? page.getByTestId('list-row') : activity;
  if (phone) {
    await expect(activity).toHaveCount(3);
    await page.getByRole('link', { name: 'See all' }).click();
    await expect(page.getByRole('button', { name: 'Done', pressed: true })).toBeVisible();
    const today = page.locator('details.dcard').filter({
      has: page.getByRole('heading', { level: 3, name: 'Today', exact: true }),
    });
    await expect(today).toHaveAttribute('open', '');
    await expect(today.getByTestId('list-row').first()).toContainText('You');
  }
  await expect(rows.filter({ hasText: 'Walk, 45 min' })).toBeVisible();
  await expect(rows.filter({ hasText: 'Meal: Salmon kibble, 300 g' })).toBeVisible();
  await expect(
    rows.filter({ hasText: 'Grooming: Bath, Ears. Used the oatmeal shampoo' }),
  ).toBeVisible();
});

// QA-29: a medication log checks off the open dose of the same medication, and Undo takes both back.
test('a medication log checks off the matching dose, and Undo deletes both records', async ({
  page,
}) => {
  await signUp(page, 'log-med');
  await addPet(page, 'Momo');
  await page.getByRole('tab', { name: 'Health' }).click();
  await page.getByRole('button', { name: 'Add a medication' }).click();
  await page.getByLabel('Medication', { exact: true }).fill('Carprofen');
  await page.getByLabel('Time', { exact: true }).fill('09:00');
  await page.getByRole('button', { name: 'Add medication' }).click();
  const doses = page.getByRole('list', { name: 'Doses of Carprofen' });
  await expect(doses.getByRole('listitem').first()).toBeVisible();

  const logCarprofen = async () => {
    await openSheet(page);
    await sheet(page).getByRole('button', { name: 'Medication', exact: true }).first().click();
    // The pet's current medication is offered in the picker.
    const panel = await openPicker(page, 'Medication');
    await expect(panel.locator('[role="option"]:not([data-action])')).toHaveText(['Carprofen']);
    await panel.getByRole('combobox').fill('Carprofen 25mg');
    await panel.getByRole('option', { name: 'Use “Carprofen 25mg”' }).click();
    await expect(panel).toBeHidden();
    await sheet(page).getByRole('button', { name: 'Save medication' }).click();
  };

  await logCarprofen();
  await expect(toast(page, 'Logged Carprofen 25mg and checked off “Carprofen”.')).toBeVisible();
  await expect(doses.getByText('Given', { exact: true })).toHaveCount(1);

  // Undo deletes the log and the dose.
  await toast(page, 'checked off').getByRole('button', { name: 'Undo' }).click();
  await expect(doses.getByText('Given', { exact: true })).toHaveCount(0);
  await expect(page.getByTestId('activity-row')).toHaveCount(0);

  await logCarprofen();
  await expect(doses.getByText('Given', { exact: true })).toHaveCount(1);
  await waitSynced(page);
  const logs = await pulled(page, 'careLog');
  expect(logs).toHaveLength(1);
  const doseRecords = await pulled(page, 'medicationDose');
  expect(doseRecords).toHaveLength(1);
  expect(logs[0]?.data.medicationId).toBe(doseRecords[0]?.data.medicationId);

  // A name shorter than three characters never checks anything off.
  await openSheet(page);
  await sheet(page).getByRole('button', { name: 'Medication', exact: true }).first().click();
  await typeMedication(page, 'Ca');
  await sheet(page).getByRole('button', { name: 'Save medication' }).click();
  await expect(toast(page, 'Logged Ca for Momo.')).toBeVisible();
  await waitSynced(page);
  expect(await pulled(page, 'careLog')).toHaveLength(2);
  expect(await pulled(page, 'medicationDose')).toHaveLength(1);
});

test('"remind me again" adds a once reminder of the right category', async ({ page }) => {
  await signUp(page, 'log-again');
  await addPet(page, 'Momo');
  await openSheet(page);
  await sheet(page).getByRole('button', { name: 'Grooming', exact: true }).first().click();
  await sheet(page).getByRole('button', { name: 'Bath', exact: true }).click();
  await pick(page, 'Remind me again (optional)', 'In 1 week');
  await sheet(page).getByRole('button', { name: 'Save grooming' }).click();
  await expect(toast(page, 'Reminder set for')).toBeVisible();

  await page.getByRole('tab', { name: 'Care' }).click();
  await expect(page.getByTestId('reminder-row').filter({ hasText: 'Bath' })).toBeVisible();
  await waitSynced(page);
  const reminders = await pulled(page, 'reminder');
  expect(reminders).toHaveLength(1);
  expect(reminders[0]?.data).toMatchObject({
    category: 'grooming',
    title: 'Bath',
    schedule: { kind: 'once', times: ['09:00'] },
  });
});

test('the profile opens the sheet on the weight form for that pet', async ({ page }) => {
  await signUp(page, 'log-preset');
  await addPet(page, 'Momo');
  await addPet(page, 'Biralo');
  await page.getByRole('button', { name: 'Log weight' }).click();
  await expect(sheet(page).getByRole('heading', { name: 'Weight for Biralo' })).toBeVisible();
  await expect(page.getByTestId('log-open')).toHaveCount(1);
});

// AC-090 (RACC-10): on the real stack, Undo in the toast takes a Log back for every kind: the record
// is gone from the lists, is still gone after a reload, and the server holds no live record for it.
// One test per kind under the AC's title (DEF-052): each kind gets the whole check on its own, so no
// kind relies on another's run and each stays inside the default test time, with no timeout raised.
const UNDO_KINDS: {
  name: string;
  /** Fills and saves the open sheet's form for this kind. */
  save: (page: Page) => Promise<void>;
  toast: string;
  /** What the saved record shows in a list, checked gone below. */
  text?: string;
  list: 'health' | 'expenses';
}[] = [
  {
    name: 'Meal',
    save: async (page) => {
      await sheet(page).getByLabel('Food').fill('Undo kibble');
      await sheet(page).getByLabel('Quantity').fill('300');
      await sheet(page).getByRole('button', { name: 'Save meal' }).click();
    },
    toast: 'Logged a meal for Momo',
    text: 'Undo kibble',
    list: 'health',
  },
  {
    name: 'Walk',
    save: async (page) => {
      await sheet(page).getByRole('button', { name: '45 min' }).click();
    },
    toast: 'Logged a 45 minute walk for Momo',
    text: 'Walk, 45 min',
    list: 'health',
  },
  {
    name: 'Grooming',
    save: async (page) => {
      await sheet(page).getByRole('button', { name: 'Bath', exact: true }).click();
      await sheet(page).getByLabel('Note (optional)').fill('Undo shampoo');
      await sheet(page).getByRole('button', { name: 'Save grooming' }).click();
    },
    toast: 'Grooming logged for Momo.',
    text: 'Undo shampoo',
    list: 'health',
  },
  {
    name: 'Medication',
    save: async (page) => {
      await typeMedication(page, 'Undo drops');
      await sheet(page).getByRole('button', { name: 'Save medication' }).click();
    },
    toast: 'Logged Undo drops for Momo.',
    text: 'Undo drops',
    list: 'health',
  },
  {
    name: 'Weight',
    save: async (page) => {
      await sheet(page).getByRole('button', { name: 'Raise by 0.1' }).click();
      await sheet(page).getByRole('button', { name: 'Save weight' }).click();
    },
    toast: 'Saved Momo’s weight',
    list: 'health',
  },
  {
    name: 'Note',
    save: async (page) => {
      await sheet(page).getByRole('button', { name: 'Limping' }).click();
      await sheet(page).getByRole('button', { name: 'Save note' }).click();
    },
    toast: 'Note saved for Momo',
    text: 'Limping',
    list: 'health',
  },
  {
    name: 'Expense',
    save: async (page) => {
      await sheet(page).getByLabel('Amount').fill('77.77');
      await sheet(page).getByRole('button', { name: 'Vet', exact: true }).click();
      await sheet(page).getByRole('button', { name: 'Save expense' }).click();
    },
    toast: 'Added ',
    text: '77.77',
    list: 'expenses',
  },
  {
    name: 'Vet visit',
    save: async (page) => {
      await sheet(page).getByLabel('Reason').fill('Undo check-up');
      await sheet(page).getByRole('button', { name: 'Save visit' }).click();
    },
    toast: 'Vet visit added for Momo',
    text: 'Undo check-up',
    list: 'health',
  },
  {
    name: 'Photo',
    save: async (page) => {
      await sheet(page).getByLabel('Choose a photo').setInputFiles({
        name: 'undo.png',
        mimeType: 'image/png',
        buffer: PNG,
      });
    },
    toast: 'New photo for Momo',
    list: 'health',
  },
];

test.describe('Undo after each Log kind removes the record from the lists, after a reload and on the server', () => {
  for (const k of UNDO_KINDS) {
    test(k.name, async ({ page }) => {
      await signUp(page, 'log-undo');
      await addPet(page, 'Momo');
      await waitSynced(page);

      await openSheet(page);
      await sheet(page).getByRole('button', { name: k.name, exact: true }).first().click();
      await k.save(page);
      const t = toast(page, k.toast);
      await expect(t).toBeVisible();
      await t.getByRole('button', { name: 'Undo' }).click();
      await expect(t).toHaveCount(0);

      const expectGone = async () => {
        await page.getByRole('link', { name: 'Home', exact: true }).first().click();
        await page.getByRole('link', { name: /Momo/ }).first().click();
        await expect(page.getByRole('heading', { level: 1, name: 'Momo' })).toBeVisible();
        await page.getByRole('tab', { name: 'Health' }).click();
        await expect(page.getByTestId('activity-row')).toHaveCount(0);
        if (k.text && k.list === 'health') await expect(page.getByText(k.text)).toHaveCount(0);
        await page.goto('/expenses');
        if (k.text && k.list === 'expenses') await expect(page.getByText(k.text)).toHaveCount(0);
      };

      await expectGone();
      await page.reload();
      await expect(page.getByTestId('log-open')).toHaveCount(1);
      await expectGone();
      await waitSynced(page);
      for (const type of [
        'careLog',
        'measurement',
        'symptomEntry',
        'expense',
        'vetVisit',
        'document',
      ]) {
        expect(await pulled(page, type), `live ${type} records`).toHaveLength(0);
      }
    });
  }
});

/** Types a medication name that is not an option into the Log sheet's picker and takes "Use “name”". */
async function typeMedication(page: Page, name: string): Promise<void> {
  const panel = await openPicker(page, 'Medication');
  await panel.getByRole('combobox').fill(name);
  await panel.getByRole('option', { name: `Use “${name}”` }).click();
  await expect(panel).toBeHidden();
  await expect(pickerTrigger(page, 'Medication')).toContainText(name);
}

// SPEC-petcare-003 5.10.5 S4-2 (AC-159): the Log medication picker over the pet's current medications.
test('S4-2: the Log medication picker saves a pick, a typed name or a new medication, and Cancel keeps the sheet', async ({
  page,
}) => {
  await signUp(page, 'log-med-picker');
  await addPet(page, 'Momo');
  await page.getByRole('tab', { name: 'Health' }).click();
  await page.getByRole('button', { name: 'Add a medication' }).click();
  await page.getByLabel('Medication', { exact: true }).fill('Carprofen');
  await page.getByLabel('Time', { exact: true }).fill('09:00');
  await page.getByRole('button', { name: 'Add medication' }).click();
  await expect(page.getByRole('list', { name: 'Doses of Carprofen' })).toBeVisible();

  const openMedication = async () => {
    await openSheet(page);
    await sheet(page).getByRole('button', { name: 'Medication', exact: true }).first().click();
  };
  const careLogs = async () => (await pulled(page, 'careLog')).map((c) => c.data);

  // A pick saves the name and the id.
  await openMedication();
  await pick(page, 'Medication', 'Carprofen');
  await expect(pickerTrigger(page, 'Medication')).toContainText('Carprofen');
  await sheet(page).getByRole('button', { name: 'Save medication' }).click();
  await expect(toast(page, 'Logged Carprofen')).toBeVisible();
  await expect(sheet(page)).toBeHidden();

  // A typed name saves the name only.
  await openMedication();
  await typeMedication(page, 'Fish oil');
  await sheet(page).getByRole('button', { name: 'Save medication' }).click();
  await expect(toast(page, 'Logged Fish oil for Momo.')).toBeVisible();
  await expect(sheet(page)).toBeHidden();

  // A new medication opens the form over the sheet; its Save fills the field and the log saves both.
  await openMedication();
  await sheet(page).getByLabel('Dose (optional)').fill('1 tablet');
  await pickNew(page, 'Medication', 'Probiotic');
  const child = page.getByRole('dialog', { name: 'Add medication' });
  await expect(child).toBeVisible();
  await expect(child.getByLabel('Medication', { exact: true })).toHaveValue('Probiotic');
  await child.getByLabel('Time', { exact: true }).fill('10:00');
  await child.getByRole('button', { name: 'Add medication' }).click();
  await expect(child).toBeHidden();
  await expect(sheet(page)).toBeVisible();
  await expect(pickerTrigger(page, 'Medication')).toContainText('Probiotic');
  await expect(pickerTrigger(page, 'Medication')).toBeFocused();
  await expect(sheet(page).getByLabel('Dose (optional)')).toHaveValue('1 tablet');
  await sheet(page).getByRole('button', { name: 'Save medication' }).click();
  await expect(toast(page, 'Logged Probiotic')).toBeVisible();
  await expect(sheet(page)).toBeHidden();

  // Cancel creates nothing and keeps the sheet's other values.
  await openMedication();
  await sheet(page).getByLabel('Dose (optional)').fill('2 drops');
  await sheet(page).getByRole('button', { name: 'Topical' }).click();
  await pickNew(page, 'Medication', 'Never saved');
  await expect(child).toBeVisible();
  await child.getByRole('button', { name: 'Cancel' }).click();
  await expect(child).toBeHidden();
  await expect(sheet(page)).toBeVisible();
  await expect(sheet(page).getByLabel('Dose (optional)')).toHaveValue('2 drops');
  await expect(sheet(page).getByRole('button', { name: 'Topical' })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await expect(pickerTrigger(page, 'Medication')).not.toContainText('Never saved');
  await expect(pickerTrigger(page, 'Medication')).toBeFocused();

  await waitSynced(page);
  const medications = await pulled(page, 'medication');
  expect(medications.map((m) => m.data.name).sort()).toEqual(['Carprofen', 'Probiotic']);
  const logs = await careLogs();
  const carprofen = logs.find((l) => l.medicationName === 'Carprofen');
  const fish = logs.find((l) => l.medicationName === 'Fish oil');
  const probiotic = logs.find((l) => l.medicationName === 'Probiotic');
  const medicationIdOf = (name: string) => medications.find((m) => m.data.name === name)?.id;
  expect(carprofen?.medicationId).toBe(medicationIdOf('Carprofen'));
  expect(fish).toBeDefined();
  expect(fish?.medicationId).toBeUndefined();
  expect(probiotic?.medicationId).toBe(medicationIdOf('Probiotic'));
  expect(probiotic?.doseText).toBe('1 tablet');
  expect(logs).toHaveLength(3);
});
