import { expect, test } from './support/test';
import type { Page } from './support/test';
import { waitSynced } from './support/app';
import {
  animationsSettled,
  contactDialog,
  healthWithContacts,
  openPicker,
  openVaccinationForm,
  outboxRows,
  pickNew,
  pickerTrigger,
  pull,
  stackTop,
} from './support/controls';

// SPEC-petcare-003 5.10.3 S2-4 and S2-5; SPEC-petcare-004 5.7.4 (Enter on "+ Add new") and 5.7.5 (Focus). Written
// from the SPEC; red until the Given by picker and the nested contact form exist (pr2b-05).

const contacts = async (page: Page) =>
  (await pull(page)).changes.filter((c) => c.type === 'contact' && c.deletedAt === null);

test('S2-4: a new vet added from Given by fills the field, and Cancel creates nothing', async ({
  page,
}) => {
  await healthWithContacts(page, 'pc-new', ['Dr. Rai']);
  const vaccination = await openVaccinationForm(page);
  await vaccination.getByLabel('Vaccine', { exact: true }).fill('Rabies');
  const trigger = pickerTrigger(page, 'Given by');
  const child = contactDialog(page);

  await test.step('Save: the panel closes first, the form opens prefilled, Save fills Given by', async () => {
    const panel = await openPicker(page, 'Given by');
    await panel.getByRole('combobox').fill('Dr Shah');
    await expect(panel.getByRole('option', { name: /Add new vet.*Dr Shah/ })).toBeVisible();
    await panel.locator('[role="option"][data-action="add"]').first().click();
    await expect(page.locator('.pickpanel:popover-open')).toHaveCount(0);

    await expect(child).toBeVisible();
    await expect(child.getByLabel('Name')).toHaveValue('Dr Shah');
    await expect(child.getByRole('button', { name: /^Role.*Vet/ })).toBeVisible();
    await expect(child.getByLabel('Phone')).toBeFocused();

    await child.getByLabel('Phone').fill('+977 1 555 0111');
    await child.getByRole('button', { name: 'Add contact' }).click();
    await expect(child).toBeHidden();
    await expect(page.locator('.pickpanel:popover-open')).toHaveCount(0);
    await expect(trigger).toHaveAccessibleName(/^Given by.*Dr Shah/);
    await expect(trigger).toBeFocused();

    await vaccination.getByRole('button', { name: 'Add vaccination' }).click();
    await expect(vaccination).toBeHidden();
    await waitSynced(page);
    expect((await contacts(page)).map((c) => c.data.name)).toEqual(
      expect.arrayContaining(['Dr. Rai', 'Dr Shah']),
    );
  });

  await test.step('Cancel: nothing is created, the outbox and the contact count are unchanged', async () => {
    const before = (await contacts(page)).length;
    const second = await openVaccinationForm(page);
    await second.getByLabel('Vaccine', { exact: true }).fill('Distemper');
    await pickNew(page, 'Given by', 'Dr Patel');
    await expect(child).toBeVisible();
    await child.getByRole('button', { name: 'Cancel' }).click();
    await expect(child).toBeHidden();
    await expect(second).toBeVisible();
    await expect(trigger).toBeFocused();
    await expect(trigger).not.toHaveAccessibleName(/Dr Patel/);

    // The write of a contact would be in the outbox at once (recipe: read the stored value, not the screen).
    expect((await outboxRows(page)).filter((r) => r.type === 'contact')).toEqual([]);
    expect(await contacts(page)).toHaveLength(before);
  });
});

test('S2-5: two open sheets and an open panel keep their nodes and values from 820 to 1280 to 390', async ({
  page,
}) => {
  await page.setViewportSize({ width: 820, height: 900 });
  await healthWithContacts(page, 'pc-resize', ['Dr. Rai']);
  const vaccination = await openVaccinationForm(page);
  await vaccination.getByLabel('Vaccine', { exact: true }).fill('Typed before resize');
  await pickNew(page, 'Given by', 'Dr Shah');
  const child = contactDialog(page);
  await expect(child).toBeVisible();
  await child.getByLabel('Phone').fill('+977 555 0100');

  // The Role picker of the nested form, open with a query and an active option.
  const role = await openPicker(page, 'Role');
  await role.getByRole('combobox').fill('cli');
  await page.keyboard.press('ArrowDown');
  const active = await role.getByRole('combobox').getAttribute('aria-activedescendant');
  expect(active).toBeTruthy();
  const activeName = await page.locator(`[id="${active}"]`).innerText();

  // The same DOM nodes before and after: a handle and an expando on each.
  const nodes = {
    vaccination: await vaccination.elementHandle(),
    child: await child.elementHandle(),
    panel: await role.elementHandle(),
    search: await role.getByRole('combobox').elementHandle(),
  };
  for (const [name, handle] of Object.entries(nodes)) {
    expect(handle, name).not.toBeNull();
    await handle?.evaluate((el) => {
      (el as unknown as { __kept: number }).__kept = 42;
    });
  }

  for (const width of [1280, 390]) {
    await page.setViewportSize({ width, height: 900 });
    await page.waitForFunction((w) => window.innerWidth === w, width);
    await animationsSettled(page);

    for (const [name, handle] of Object.entries(nodes)) {
      const same = await handle?.evaluate(
        (el) => el.isConnected && (el as unknown as { __kept?: number }).__kept === 42,
      );
      expect(same, `${name} is the same node at ${width}`).toBe(true);
    }
    await expect(vaccination).toBeVisible();
    await expect(child).toBeVisible();
    await expect(vaccination.getByLabel('Vaccine', { exact: true })).toHaveValue(
      'Typed before resize',
    );
    await expect(child.getByLabel('Phone')).toHaveValue('+977 555 0100');
    await expect(child.getByLabel('Name')).toHaveValue('Dr Shah');
    expect(await page.locator('.pickpanel:popover-open').count(), `panel open at ${width}`).toBe(1);
    await expect(role.getByRole('combobox')).toHaveValue('cli');
    await expect(role.getByRole('combobox')).toHaveAttribute('aria-activedescendant', active ?? '');
    expect(await page.locator(`[id="${active}"]`).innerText()).toBe(activeName);
    expect(await stackTop(page), `the child is still the top level at ${width}`).not.toBeNull();
  }
});
