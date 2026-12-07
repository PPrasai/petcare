import { expect } from './test';
import type { Locator, Page } from './test';
import { addPet, openDisclosure, signUp, waitSynced } from './app';

// Helpers for the picker and the form stack (SPEC-petcare-004 5.7.4-5.7.5, SPEC-petcare-003 5.10.3). They find
// everything by role and name, `data-picker-trigger` and `:popover-open`, never by a class of the product's own,
// except `.pickpanel`/`.pickfld`, which SPEC-004 5.7.4 names as the panel and its field wrapper.

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** The picker's trigger: a button with `data-picker-trigger` whose name starts with the field label (UQ-09). */
export const pickerTrigger = (scope: Page | Locator, label: string): Locator =>
  scope
    .getByRole('button', { name: new RegExp(`^${escape(label)}`) })
    .and(scope.locator('[data-picker-trigger]'));

/** The open panel of a picker: the `[popover]` dialog inside the trigger's field wrapper. */
export const pickerPanel = (trigger: Locator): Locator =>
  trigger.locator('xpath=ancestor::*[contains(@class, "pickfld")][1]').locator('.pickpanel');

/** Opens the picker's panel and waits for it to be open (`:popover-open`). */
export async function openPicker(page: Page, label: string): Promise<Locator> {
  const trigger = pickerTrigger(page, label);
  await trigger.click();
  const panel = pickerPanel(trigger);
  await expect(panel).toBeVisible();
  await expect(panel.getByRole('combobox')).toBeFocused();
  return panel;
}

/** Picks an existing option of a single picker by its name, and waits for the panel to close. */
export async function pick(page: Page, label: string, optionName: string | RegExp): Promise<void> {
  const trigger = pickerTrigger(page, label);
  const panel = await openPicker(page, label);
  await panel.getByRole('option', { name: optionName }).click();
  await expect(panel).toBeHidden();
  await expect(trigger).toBeFocused();
}

/**
 * Toggles each named option of a multi picker (the panel stays open between toggles), then closes the panel with
 * its Done button and waits for the trigger to hold focus again. A name that two options share needs a RegExp.
 */
export async function pickMany(
  page: Page,
  label: string,
  names: (string | RegExp)[],
): Promise<void> {
  const trigger = pickerTrigger(page, label);
  const panel = await openPicker(page, label);
  for (const name of names) {
    const option = panel.getByRole('option', { name });
    await option.click();
    await expect(option).toHaveAttribute('aria-selected', 'true');
    await expect(panel).toBeVisible();
  }
  await panel.getByRole('button', { name: 'Done' }).click();
  await expect(panel).toBeHidden();
  await expect(trigger).toBeFocused();
}

/**
 * Types `query` in the picker and presses its "+ Add new" row; the panel closes and the child form opens. A picker
 * with two such rows (For: issue, symptom) takes the row's `thing` ("symptom"); otherwise the first row.
 */
export async function pickNew(
  page: Page,
  label: string,
  query: string,
  thing?: string,
): Promise<void> {
  const panel = await openPicker(page, label);
  await panel.getByRole('combobox').fill(query);
  const rows = panel.locator('[role="option"][data-action="add"]');
  await (thing ? rows.filter({ hasText: `Add new ${thing}` }) : rows).first().click();
  await expect(panel).toBeHidden();
}

/** Lets the finite animations settle: proof that a resize, a panel or a sheet stopped moving. */
export async function animationsSettled(page: Page): Promise<void> {
  await page.evaluate(() =>
    Promise.all(
      document
        .getAnimations()
        .filter((a) => a.effect?.getComputedTiming().iterations !== Infinity)
        .map((a) => a.finished.catch(() => undefined)),
    ),
  );
}

/** The id of the topmost stack entry: `history.state.formStack` (SPEC-004 5.7.5), or null. */
export const stackTop = (page: Page): Promise<string | null> =>
  page.evaluate(() => (history.state as { formStack?: string } | null)?.formStack ?? null);

/** The stored stacks: every `petcare-form-stack:` key of this page's origin with its parsed value. */
export const storedStacks = (page: Page): Promise<Record<string, unknown>> =>
  page.evaluate(() => {
    const out: Record<string, unknown> = {};
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i) ?? '';
      if (key.startsWith('petcare-form-stack:'))
        out[key] = JSON.parse(localStorage.getItem(key) ?? 'null');
    }
    return out;
  });

/** The outbox rows of every local user database, in sequence order, read from IndexedDB itself. */
export const outboxRows = (page: Page): Promise<{ type: string; op: string; id: string }[]> =>
  page.evaluate(async () => {
    const names = (await indexedDB.databases())
      .map((d) => d.name ?? '')
      .filter((n) => n.startsWith('petcare-u-'));
    const rows: { type: string; op: string; id: string }[] = [];
    for (const name of names) {
      const part = await new Promise<{ type: string; op: string; id: string }[]>(
        (resolve, reject) => {
          const open = indexedDB.open(name);
          open.onerror = () => reject(open.error);
          open.onsuccess = () => {
            const db = open.result;
            if (!db.objectStoreNames.contains('outbox')) {
              db.close();
              resolve([]);
              return;
            }
            const all = db.transaction('outbox').objectStore('outbox').getAll();
            all.onerror = () => reject(all.error);
            all.onsuccess = () => {
              db.close();
              resolve(all.result as { type: string; op: string; id: string }[]);
            };
          };
        },
      );
      rows.push(...part);
    }
    return rows;
  });

type Change = { type: string; id: string; deletedAt: string | null; data: Record<string, unknown> };
/** The server's pull: its changes and conflicts. */
export const pull = async (page: Page): Promise<{ changes: Change[]; conflicts: unknown[] }> =>
  (await page.request.get('/api/sync/pull')).json();

/** On /contacts: adds one contact by name (and phone) through the page's form, and waits for its row. */
export async function addContact(page: Page, name: string, phone?: string): Promise<void> {
  await page.goto('/contacts');
  await page
    .getByRole('button', { name: /^Add (a )?contact$/ })
    .first()
    .click();
  const dialog = page.getByRole('dialog', { name: 'Add contact' });
  await dialog.getByLabel('Name').fill(name);
  if (phone) await dialog.getByLabel('Phone').fill(phone);
  await dialog.getByRole('button', { name: 'Add contact' }).click();
  await expect(page.getByTestId('contact-row').filter({ hasText: name })).toBeVisible();
}

/** A signed-up user with one pet (Momo) and the given contacts, on the pet's Health tab. */
export async function healthWithContacts(
  page: Page,
  label: string,
  contacts: string[] = ['Dr. Rai', 'Dr Shah'],
): Promise<string> {
  const email = await signUp(page, label);
  await addPet(page, 'Momo');
  for (const name of contacts) await addContact(page, name);
  await waitSynced(page);
  await page.getByRole('link', { name: 'Home', exact: true }).first().click();
  await page.getByRole('link', { name: 'Momo' }).first().click();
  await page.getByRole('tab', { name: 'Health' }).click();
  return email;
}

/** The vaccination form, opened from the Health tab: returns its dialog. */
export async function openVaccinationForm(page: Page): Promise<Locator> {
  await openDisclosure(page, 'Vaccinations');
  await page.getByRole('button', { name: 'Add a vaccination' }).click();
  const dialog = page.getByRole('dialog', { name: 'Add vaccination' });
  await expect(dialog).toBeVisible();
  return dialog;
}

/** The contact form nested over the vaccination form. */
export const contactDialog = (page: Page): Locator =>
  page.getByRole('dialog', { name: 'Add contact' });

/**
 * Leaves a two-level stack with a dirty parent (the vaccination form with a vaccine typed, and the contact form
 * opened from Given by) and waits until the browser has stored it. Returns the stored path.
 */
export async function leaveStoredStack(page: Page): Promise<string> {
  const vaccination = await openVaccinationForm(page);
  await vaccination.getByLabel('Vaccine', { exact: true }).fill('Rabies');
  await pickNew(page, 'Given by', 'Dr Singh');
  await expect(contactDialog(page)).toBeVisible();
  const path = new URL(page.url()).pathname;
  // The write is debounced 300 ms after a draft change: wait for the stored value itself (recipe: settled). The
  // stored shape is the store's own, so the proof is that the typed draft is in it.
  await expect
    .poll(async () => JSON.stringify(Object.values(await storedStacks(page))).includes('Rabies'))
    .toBe(true);
  return path;
}

/** A segmented field's group, named by its visible label (SPEC-petcare-003 5.10.6 S5-1). */
export const segmentGroup = (scope: Page | Locator, label: string): Locator =>
  scope.getByRole('group', { name: label, exact: true });

/** Picks one option of a segmented field by the field's label and the option's name. */
export async function segment(page: Page, label: string, option: string | RegExp): Promise<void> {
  const button = segmentGroup(page, label).getByRole('button', { name: option });
  await button.click();
  await expect(button).toHaveAttribute('aria-pressed', 'true');
}

// Health records through the page's own forms (SPEC-petcare-003 5.10.4), on a pet's Health tab.
const healthArea = (page: Page, area: 'sym' | 'cond' | 'meds'): Locator =>
  page.locator(`[data-area="${area}"]`);

/** Adds a symptom; `partOf` is picked on the "Part of" picker. */
export async function addSymptom(
  page: Page,
  description: string,
  partOf?: string | RegExp,
): Promise<void> {
  await healthArea(page, 'sym').getByRole('button', { name: 'Add a symptom' }).click();
  const dialog = page.getByRole('dialog', { name: 'Add symptom' });
  await dialog.getByLabel('What you noticed').fill(description);
  if (partOf) await pick(page, 'Part of', partOf);
  await dialog.getByRole('button', { name: 'Add symptom' }).click();
  await expect(dialog).toBeHidden();
}

/** Adds a condition (an allergy, the form's default) by name. */
export async function addCondition(page: Page, name: string): Promise<void> {
  await healthArea(page, 'cond').getByRole('button', { name: 'Add a condition' }).click();
  const dialog = page.getByRole('dialog', { name: 'Add condition' });
  await dialog.getByLabel('Condition name').fill(name);
  await dialog.getByRole('button', { name: 'Add condition' }).click();
  await expect(dialog).toBeHidden();
}

/** "Start an issue" from a symptom, naming the issue; the symptom becomes part of it. */
export async function startIssue(page: Page, symptom: string, issue: string): Promise<void> {
  await healthArea(page, 'sym')
    .getByRole('button', { name: `Start an issue from ${symptom}` })
    .click();
  const dialog = page.getByRole('dialog', { name: 'Add condition' });
  await dialog.getByLabel('Condition name').fill(issue);
  await dialog.getByRole('button', { name: 'Add condition' }).click();
  await expect(dialog).toBeHidden();
}

/** Adds a medication with a daily time, "For" the given options (names or RegExps of the options). */
export async function addMedication(
  page: Page,
  name: string,
  forOptions: (string | RegExp)[] = [],
): Promise<void> {
  await healthArea(page, 'meds').getByRole('button', { name: 'Add a medication' }).click();
  const dialog = page.getByRole('dialog', { name: 'Add medication' });
  await dialog.getByLabel('Medication', { exact: true }).fill(name);
  await dialog.getByLabel('Time', { exact: true }).fill('09:00');
  if (forOptions.length > 0) await pickMany(page, 'For', forOptions);
  await dialog.getByRole('button', { name: 'Add medication' }).click();
  await expect(dialog).toBeHidden();
}
