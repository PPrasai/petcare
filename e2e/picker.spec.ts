import { expect, test } from './support/test';
import {
  addCondition,
  animationsSettled,
  healthWithContacts,
  openPicker,
  openVaccinationForm,
  pickerPanel,
  pickerTrigger,
} from './support/controls';

// SPEC-petcare-003 5.10.3 S2-1 and S2-3; SPEC-petcare-004 5.7.4 (keyboard table, placement). Written from the SPEC
// before the Given by picker exists on the vaccination form (pr2b-05); red until then.

test('S2-1: the picker works by keyboard in single and multi mode, and Escape closes only the panel', async ({
  page,
}) => {
  await healthWithContacts(page, 'pk-keys');

  // The multi step runs first (DIS-petcare-020: For is the first multi picker, at S3): it needs the pet's issues, and
  // it saves its medication so the vaccination steps start from a clean Health tab.
  await test.step('multi: toggles keep the panel open, Escape closes only the panel', async () => {
    await addCondition(page, 'Ear itch');
    await addCondition(page, 'Skin rash');
    await page
      .locator('[data-area="meds"]')
      .getByRole('button', { name: 'Add a medication' })
      .click();
    const medication = page.getByRole('dialog', { name: 'Add medication' });
    await medication.getByLabel('Medication', { exact: true }).fill('Ear drops');
    await medication.getByLabel('Time', { exact: true }).fill('09:00');
    const forTrigger = pickerTrigger(page, 'For');
    const forPanel = pickerPanel(forTrigger);
    const forSearch = forPanel.getByRole('combobox');
    const chosen = forPanel.getByRole('option', { selected: true });

    await forTrigger.focus();
    await page.keyboard.press('Enter');
    await expect(forPanel).toBeVisible();
    await expect(forSearch).toBeFocused();
    await page.keyboard.press('Home');
    await page.keyboard.press('Enter');
    await expect(chosen).toHaveCount(1);
    await expect(forPanel).toBeVisible();
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('Enter');
    await expect(chosen).toHaveCount(2);
    await expect(forPanel).toBeVisible();
    await expect(forSearch).toBeFocused();

    // Escape closes only the panel: the form stays, the trigger holds focus and both choices stay.
    await page.keyboard.press('Escape');
    await expect(forPanel).toBeHidden();
    await expect(medication).toBeVisible();
    await expect(forTrigger).toBeFocused();
    await expect(page.getByRole('list', { name: 'For' }).getByRole('listitem')).toHaveCount(2);

    await medication.getByRole('button', { name: 'Add medication' }).click();
    await expect(medication).toBeHidden();
  });

  const dialog = await openVaccinationForm(page);
  const trigger = pickerTrigger(page, 'Given by');
  const panel = pickerPanel(trigger);
  const search = panel.getByRole('combobox');
  const options = panel.getByRole('listbox').getByRole('option');

  await test.step('single: open from the keyboard, search, move, pick with the table keys', async () => {
    await trigger.focus();
    await page.keyboard.press('Enter');
    await expect(panel).toBeVisible();
    await expect(search).toBeFocused();

    // Home, End, Down and Up move the active option; the arrows reach the "+ Add new" row (the last option).
    await page.keyboard.press('Home');
    await expect(search).toHaveAttribute(
      'aria-activedescendant',
      (await options.first().getAttribute('id')) ?? '',
    );
    await page.keyboard.press('End');
    const last = options.last();
    await expect(last).toHaveAttribute('data-action', 'add');
    await expect(search).toHaveAttribute(
      'aria-activedescendant',
      (await last.getAttribute('id')) ?? '',
    );
    await page.keyboard.press('Home');
    await page.keyboard.press('ArrowDown');
    await expect(search).toHaveAttribute(
      'aria-activedescendant',
      (await options.nth(1).getAttribute('id')) ?? '',
    );
    await page.keyboard.press('ArrowUp');
    await expect(search).toHaveAttribute(
      'aria-activedescendant',
      (await options.first().getAttribute('id')) ?? '',
    );

    // Search narrows the list; Enter chooses the active option, closes the panel and focuses the trigger.
    await search.fill('Shah');
    const shah = options.filter({ hasText: 'Dr Shah' });
    await expect(shah).toHaveCount(1);
    await expect(search).toHaveAttribute(
      'aria-activedescendant',
      (await shah.getAttribute('id')) ?? '',
    );
    await page.keyboard.press('Enter');
    await expect(panel).toBeHidden();
    await expect(trigger).toBeFocused();
    await expect(trigger).toHaveAccessibleName(/^Given by.*Dr Shah/);
  });

  await test.step('single: Escape closes only the panel; the sheet stays and the old value stays', async () => {
    await page.keyboard.press('Enter');
    await expect(panel).toBeVisible();
    await search.fill('Rai');
    await page.keyboard.press('Escape');
    await expect(panel).toBeHidden();
    await expect(dialog).toBeVisible();
    await expect(trigger).toBeFocused();
    await expect(trigger).toHaveAccessibleName(/^Given by.*Dr Shah/);
  });

  await test.step('single: Tab closes the panel and moves focus on', async () => {
    await page.keyboard.press('Enter');
    await expect(panel).toBeVisible();
    await page.keyboard.press('Tab');
    await expect(panel).toBeHidden();
    await expect(dialog).toBeVisible();
    expect(await page.evaluate(() => document.activeElement === document.body)).toBe(false);
  });
});

test('S2-3: an open panel stays inside the viewport at 390, 820 and 1280 with no sideways scroll', async ({
  page,
}) => {
  await healthWithContacts(page, 'pk-fit');
  for (const width of [390, 820, 1280]) {
    await page.setViewportSize({ width, height: 844 });
    await animationsSettled(page);
    await openVaccinationForm(page);
    const panel = await openPicker(page, 'Given by');
    await animationsSettled(page);

    const geometry = await page.evaluate(() => {
      const doc = document.documentElement;
      const r = document
        .querySelector<HTMLElement>('.pickpanel:popover-open')
        ?.getBoundingClientRect();
      return {
        overflow: doc.scrollWidth - doc.clientWidth,
        box: r ? { left: r.left, top: r.top, right: r.right, bottom: r.bottom } : null,
        vw: window.innerWidth,
        vh: window.innerHeight,
      };
    });
    expect(geometry.overflow, `sideways scroll at ${width}`).toBe(0);
    expect(geometry.box, `the open panel at ${width}`).not.toBeNull();
    const box = geometry.box as NonNullable<typeof geometry.box>;
    expect(box.left, `left at ${width}`).toBeGreaterThanOrEqual(0);
    expect(box.top, `top at ${width}`).toBeGreaterThanOrEqual(0);
    expect(box.right, `right at ${width}`).toBeLessThanOrEqual(geometry.vw);
    expect(box.bottom, `bottom at ${width}`).toBeLessThanOrEqual(geometry.vh);

    // Close the panel, then the clean form, for the next width.
    await page.keyboard.press('Escape');
    await expect(panel).toBeHidden();
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog', { name: 'Add vaccination' })).toBeHidden();
  }
});

test('S2-1 (F2): below 860 px a tap on the scrim above the panel closes it and focuses the trigger', async ({
  page,
}) => {
  await healthWithContacts(page, 'pk-scrim');
  await page.setViewportSize({ width: 390, height: 844 });
  await animationsSettled(page);
  const dialog = await openVaccinationForm(page);
  const trigger = pickerTrigger(page, 'Given by');
  const panel = await openPicker(page, 'Given by');
  await animationsSettled(page);
  const box = await panel.boundingBox();
  expect(box, 'the open panel').not.toBeNull();
  expect((box as NonNullable<typeof box>).y, 'room above the panel to tap').toBeGreaterThan(90);

  await page.mouse.click(195, 80);
  await expect(panel).toBeHidden();
  await expect(dialog).toBeVisible();
  await expect(trigger).toBeFocused();
});
