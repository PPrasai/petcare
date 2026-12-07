import { expect, test } from './support/test';
import type { Locator, Page } from './support/test';
import { addPet, signUp, waitSynced } from './support/app';
import {
  contactDialog,
  healthWithContacts,
  leaveStoredStack,
  openVaccinationForm,
  outboxRows,
  pickNew,
  pickerTrigger,
  pull,
  stackTop,
  storedStacks,
} from './support/controls';

// SPEC-petcare-003 5.10.3 S2-8, S2-10, S2-11, S2-14; SPEC-petcare-004 5.7.5 (closing and Back, persistence, the
// resume notice, focus). Written from the SPEC; red until the form stack and the contact wiring exist (pr2b-04/05).

const vaccinationDialog = (page: Page) => page.getByRole('dialog', { name: 'Add vaccination' });
const discardDialog = (page: Page) =>
  page.getByRole('dialog', { name: 'Discard this new contact?' });

/** Opens the nested contact form from Given by and returns [parentId, childId]. */
async function openChild(page: Page, query: string): Promise<[string, string]> {
  const parentId = await stackTop(page);
  expect(parentId, 'the vaccination form has a history entry').not.toBeNull();
  await pickNew(page, 'Given by', query);
  await expect(contactDialog(page)).toBeVisible();
  const childId = await stackTop(page);
  expect(childId, 'the contact form has its own history entry').not.toBeNull();
  expect(childId).not.toBe(parentId);
  return [parentId as string, childId as string];
}

/** Waits for the stack's own `history.back()` to land: the state names `id`, which is proof the popstate ran. */
const settledOn = (page: Page, id: string | null) =>
  expect.poll(() => stackTop(page), { message: 'history.state.formStack' }).toBe(id);

test('S2-8: Back, Escape and Cancel each close exactly one level, and a dirty child asks first', async ({
  page,
}) => {
  await healthWithContacts(page, 'fs-close', ['Dr. Rai']);
  const parent = await openVaccinationForm(page);
  const child = contactDialog(page);
  const url = page.url();
  const parentId = (await stackTop(page)) as string;

  const closes: [string, () => Promise<unknown>][] = [
    ['Back', () => page.goBack()],
    ['Escape', () => page.keyboard.press('Escape')],
    ['Cancel', () => child.getByRole('button', { name: 'Cancel' }).click()],
  ];
  for (const [path, close] of closes) {
    await test.step(`a clean child closes by ${path}: only the child, same URL, state is the parent`, async () => {
      await openChild(page, 'Dr Shah');
      await close();
      await expect(child).toBeHidden();
      await expect(parent).toBeVisible();
      await settledOn(page, parentId);
      expect(page.url()).toBe(url);
      await expect(parent).toBeVisible();
    });
  }

  await test.step('one more Back closes only the parent', async () => {
    await page.goBack();
    await expect(parent).toBeHidden();
    expect(page.url()).toBe(url);
    await expect.poll(() => stackTop(page)).toBeNull();
  });

  await test.step('a dialog cancel event on the top of two levels closes only the top', async () => {
    const parent2 = await openVaccinationForm(page);
    const [parent2Id] = await openChild(page, 'Dr Shah');
    await child.dispatchEvent('cancel');
    await expect(child).toBeHidden();
    // The popstate of the stack's own history.back() has run once the state names the parent again; it closes nothing.
    await settledOn(page, parent2Id);
    await expect(parent2).toBeVisible();
    expect(page.url()).toBe(url);
  });

  await test.step('a dirty child: Back asks; Keep editing keeps it and its history entry', async () => {
    const [parent3Id, childId] = await openChild(page, 'Dr Shah');
    await child.getByLabel('Phone').fill('+977 555 0100');
    await page.goBack();
    const ask = discardDialog(page);
    await expect(ask).toBeVisible();
    await ask.getByRole('button', { name: 'Keep editing' }).click();
    await expect(ask).toBeHidden();
    await expect(child).toBeVisible();
    await expect(child.getByLabel('Phone')).toHaveValue('+977 555 0100');
    await settledOn(page, childId);

    await page.goBack();
    await expect(ask).toBeVisible();
    await ask.getByRole('button', { name: 'Discard' }).click();
    await expect(child).toBeHidden();
    await expect(vaccinationDialog(page)).toBeVisible();
    await settledOn(page, parent3Id);
    expect(page.url()).toBe(url);

    // One further Back closes only the parent (its own draft was never changed, so it closes without asking).
    await page.goBack();
    await expect(vaccinationDialog(page)).toBeHidden();
    expect(page.url()).toBe(url);
  });
});

test('S2-10: offline, a contact added in a nested form syncs before the vaccination with zero conflicts', async ({
  page,
  context,
}) => {
  await signUp(page, 'fs-offline');
  await addPet(page, 'Momo');
  await page.getByRole('tab', { name: 'Health' }).click();
  await waitSynced(page);
  await context.setOffline(true);

  const vaccination = await openVaccinationForm(page);
  await vaccination.getByLabel('Vaccine', { exact: true }).fill('Rabies');
  await pickNew(page, 'Given by', 'Dr Shah');
  const child = contactDialog(page);
  await child.getByLabel('Phone').fill('+977 555 0100');
  await child.getByRole('button', { name: 'Add contact' }).click();
  await expect(child).toBeHidden();
  await expect(pickerTrigger(page, 'Given by')).toHaveAccessibleName(/^Given by.*Dr Shah/);
  await vaccination.getByRole('button', { name: 'Add vaccination' }).click();
  await expect(vaccination).toBeHidden();

  // The outbox holds the contact's create, then the vaccination's (read from IndexedDB, in sequence order).
  const rows = (await outboxRows(page)).filter(
    (r) => r.type === 'contact' || r.type === 'vaccination',
  );
  expect(rows.map((r) => `${r.type}:${r.op}`)).toEqual(['contact:create', 'vaccination:create']);

  await context.setOffline(false);
  await waitSynced(page);
  const { changes, conflicts } = await pull(page);
  expect(conflicts).toEqual([]);
  const contact = changes.find((c) => c.type === 'contact' && c.data.name === 'Dr Shah');
  const vaccine = changes.find((c) => c.type === 'vaccination' && c.data.vaccineName === 'Rabies');
  expect(contact, 'the contact is on the server').toBeDefined();
  expect(vaccine, 'the vaccination is on the server').toBeDefined();
  expect(vaccine?.data.contactId).toBe(contact?.id);
});

test('S2-11: a child Save or Cancel focuses the parent trigger, and closing a root form focuses its opener', async ({
  page,
}) => {
  await healthWithContacts(page, 'fs-focus', ['Dr. Rai']);
  const parent = await openVaccinationForm(page);
  const trigger = pickerTrigger(page, 'Given by');
  const child = contactDialog(page);

  await test.step('a child Cancel focuses the parent trigger [data-picker-trigger="<parentId>:<field>"]', async () => {
    const [parentId] = await openChild(page, 'Dr Shah');
    await child.getByRole('button', { name: 'Cancel' }).click();
    await expect(child).toBeHidden();
    await expect(trigger).toHaveAttribute('data-picker-trigger', new RegExp(`^${parentId}:.+`));
    await expect(trigger).toBeFocused();
  });

  await test.step('a child Save focuses the parent trigger', async () => {
    const [parentId] = await openChild(page, 'Dr Shah');
    await child.getByLabel('Phone').fill('+977 555 0100');
    await child.getByRole('button', { name: 'Add contact' }).click();
    await expect(child).toBeHidden();
    await expect(trigger).toHaveAttribute('data-picker-trigger', new RegExp(`^${parentId}:.+`));
    await expect(trigger).toBeFocused();
  });

  await test.step('closing a root form returns focus to its opener, never to body', async () => {
    // The child's Save made the root dirty, so closing it asks first; Discard closes it (IF-050).
    await page.keyboard.press('Escape');
    await page
      .getByRole('dialog', { name: 'Discard this new vaccination?' })
      .getByRole('button', { name: 'Discard' })
      .click();
    await expect(parent).toBeHidden();
    const opener = page.getByRole('button', { name: 'Add a vaccination' });
    await expect(opener).toBeFocused();

    // Again, closed by Escape on a clean form.
    await opener.click();
    await expect(vaccinationDialog(page)).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(vaccinationDialog(page)).toBeHidden();
    await expect(opener).toBeFocused();
    expect(await page.evaluate(() => document.activeElement === document.body)).toBe(false);
  });
});

const notice = (page: Page): Locator =>
  page.getByRole('status').filter({ hasText: 'You have an unsaved form.' });

test('S2-14: after a relaunch the unsaved-form notice offers Resume and Discard, and nothing opens by itself', async ({
  page,
  context,
}) => {
  await healthWithContacts(page, 'fs-resume', ['Dr. Rai']);
  await leaveStoredStack(page);
  // The stored path is the route path with its search (SPEC-004 5.7.5; IF-054).
  const storedPath = (Object.values(await storedStacks(page))[0] as { path: string }).path;
  await page.close();

  await test.step('a new page at /: the notice, no sheet open; Resume reopens both in order with their drafts', async () => {
    const launched = await context.newPage();
    await launched.goto('/');
    await expect(notice(launched)).toBeVisible();
    await expect(
      notice(launched).getByRole('button', { name: 'Resume', exact: true }),
    ).toBeVisible();
    await expect(
      notice(launched).getByRole('button', { name: 'Discard', exact: true }),
    ).toBeVisible();
    await expect(launched.locator('dialog[open]')).toHaveCount(0);

    await notice(launched).getByRole('button', { name: 'Resume', exact: true }).click();
    await expect(launched).toHaveURL((url) => url.pathname + url.search === storedPath);
    await expect(vaccinationDialog(launched)).toBeVisible();
    await expect(vaccinationDialog(launched).getByLabel('Vaccine', { exact: true })).toHaveValue(
      'Rabies',
    );
    await expect(contactDialog(launched)).toBeVisible();
    await expect(contactDialog(launched).getByLabel('Name')).toHaveValue('Dr Singh');
    await expect(notice(launched)).toHaveCount(0);

    // Restore adds one history entry per level: the first Back closes only the top one.
    await launched.goBack();
    await expect(contactDialog(launched)).toBeHidden();
    await expect(vaccinationDialog(launched)).toBeVisible();
    // DEF-042: only the top level closed. The parent is the current history entry, and it is not
    // being discarded (the discard dialog is not open).
    await expect
      .poll(() => stackTop(launched), { message: 'history.state.formStack' })
      .not.toBeNull();
    await expect(
      launched.getByRole('dialog', { name: 'Discard this new vaccination?' }),
    ).toHaveCount(0);

    await test.step('the same after a reload of the stored path', async () => {
      await launched.reload();
      await expect(notice(launched)).toBeVisible();
      await expect(launched.locator('dialog[open]')).toHaveCount(0);
    });
    await launched.close();
  });

  await test.step('a second run: Discard removes the key and the notice, and nothing opens', async () => {
    const launched = await context.newPage();
    await launched.goto('/');
    await expect(notice(launched)).toBeVisible();
    expect(Object.keys(await storedStacks(launched)).length).toBeGreaterThan(0);
    await notice(launched).getByRole('button', { name: 'Discard', exact: true }).click();
    await expect(notice(launched)).toHaveCount(0);
    await expect(launched.locator('dialog[open]')).toHaveCount(0);
    expect(await storedStacks(launched)).toEqual({});
    expect(
      await launched.evaluate(
        () =>
          document.activeElement !== document.body &&
          /^H[12]$/.test(document.activeElement?.tagName ?? ''),
      ),
      'focus is on the screen heading',
    ).toBe(true);
  });
});
