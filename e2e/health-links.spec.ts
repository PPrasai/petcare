import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { addPet, signUp, waitSynced } from './support/app';

// QA-56 (c), DIS-petcare-016 (G2): symptoms, an issue started from one, "Part of", a medication
// "For" the issue, Mark resolved, End today. Nothing ever requires a link. chromium and webkit.
// Locators are scoped to their card (data-area): "Mark {name} resolved" is in both the Conditions
// card and the journal heading.

type Change = { type: string; id: string; data: Record<string, unknown> };
const pulled = async (page: Page, type: string): Promise<Change[]> => {
  const pull = await (await page.request.get('/api/sync/pull')).json();
  return pull.changes.filter((c: Change) => c.type === type);
};

test('an issue groups symptoms, a medication is for it, resolving ends it', async ({ page }) => {
  await signUp(page, 'links');
  await addPet(page, 'Momo');
  await page.getByRole('tab', { name: 'Health' }).click();
  const sym = page.locator('[data-area="sym"]');
  const cond = page.locator('[data-area="cond"]');
  const meds = page.locator('[data-area="meds"]');

  // Two symptoms, no link: a flat journal.
  for (const description of ['Scratching the left ear', 'Shaking head']) {
    await sym.getByRole('button', { name: 'Add a symptom' }).click();
    const dialog = page.getByRole('dialog', { name: 'Add symptom' });
    await expect(dialog.getByLabel('Part of')).toHaveValue('');
    await dialog.getByLabel('What you noticed').fill(description);
    await dialog.getByRole('button', { name: 'Add symptom' }).click();
    await expect(dialog).toBeHidden();
  }
  await expect(sym.getByRole('heading', { level: 3 })).toHaveCount(0);

  // Start an issue from the first one.
  await sym.getByRole('button', { name: 'Start an issue from Scratching the left ear' }).click();
  const issue = page.getByRole('dialog', { name: 'Add condition' });
  await expect(issue.getByLabel('Type')).toHaveValue('issue');
  await expect(issue.getByLabel('Condition name')).toHaveValue('Scratching the left ear');
  await issue.getByRole('button', { name: 'Add condition' }).click();
  await expect(issue).toBeHidden();
  await expect(
    sym.getByRole('heading', { level: 3, name: 'Scratching the left ear' }),
  ).toBeVisible();
  await expect(sym.getByRole('heading', { level: 3, name: 'Other symptoms' })).toBeVisible();

  // Link the other one with Part of.
  await sym
    .getByRole('list', { name: 'Other symptoms' })
    .getByRole('button', { name: /^Edit / })
    .click();
  const edit = page.getByRole('dialog', { name: 'Edit symptom' });
  await edit
    .getByLabel('Part of')
    .selectOption({ label: 'Scratching the left ear (Short-term issue)' });
  await edit.getByRole('button', { name: 'Save changes' }).click();
  await expect(edit).toBeHidden();
  await expect(sym.getByRole('heading', { level: 3, name: 'Other symptoms' })).toHaveCount(0);

  // A medication for the issue.
  await meds.getByRole('button', { name: 'Add a medication' }).click();
  const med = page.getByRole('dialog', { name: 'Add medication' });
  await expect(med.getByLabel('For')).toHaveValue('');
  await med.getByLabel('Medication', { exact: true }).fill('Ear drops');
  await med.getByLabel('Time', { exact: true }).fill('09:00');
  await med.getByLabel('For').selectOption({ label: 'Scratching the left ear (Short-term issue)' });
  await med.getByRole('button', { name: 'Add medication' }).click();
  await expect(med).toBeHidden();
  await expect(meds.getByText('For: Scratching the left ear')).toBeVisible();
  await expect(cond.getByText('Short-term issue · 2 symptoms · 1 medication')).toBeVisible();

  // Mark resolved, then End today.
  await cond.getByRole('button', { name: 'Mark resolved: Scratching the left ear' }).click();
  const ended = page.getByRole('dialog', { name: 'Scratching the left ear is resolved' });
  const endToday = ended.getByRole('button', { name: 'End today: Ear drops' });
  await endToday.click();
  // The row leaves once the write is saved, and the dialog shrinks: Done moves up. A press on Done
  // before that can lose its click when the button moves between the press and the release.
  await expect(endToday).toHaveCount(0);
  await ended.getByRole('button', { name: 'Done' }).click();
  await expect(ended).toBeHidden();

  // The symptoms fold into Resolved.
  const resolved = sym.locator('details.disc').filter({ hasText: 'Resolved' });
  await expect(resolved).toBeVisible();
  await expect(
    sym.getByRole('button', { name: 'Mark resolved: Scratching the left ear' }),
  ).toHaveCount(0);
  await expect(resolved.locator('summary')).toContainText('2 symptoms');
  if (!(await resolved.evaluate((el) => el.hasAttribute('open')))) {
    await resolved.locator('summary').click();
  }
  await expect(resolved.getByText('Shaking head')).toBeVisible();

  await waitSynced(page);
  // The links went out after their records: nothing was merged against our own create (G2-01).
  const pull = await (await page.request.get('/api/sync/pull')).json();
  expect(pull.conflicts ?? []).toEqual([]);
  const symptoms = await pulled(page, 'symptomEntry');
  const conditions = await pulled(page, 'condition');
  expect(conditions).toHaveLength(1);
  expect(symptoms.map((s) => s.data.conditionId)).toEqual([conditions[0]?.id, conditions[0]?.id]);
  const [medication] = await pulled(page, 'medication');
  expect(medication?.data.conditionId).toBe(conditions[0]?.id);

  // A day later the course shows Finished.
  await page.clock.setFixedTime(new Date(Date.now() + 25 * 3_600_000));
  await page.reload();
  await page.getByRole('tab', { name: 'Health' }).click();
  await expect(meds.getByText('Finished')).toBeVisible();
});

test('nothing requires a link: a symptom saves with none', async ({ page }) => {
  await signUp(page, 'nolink');
  await addPet(page, 'Momo');
  await page.getByRole('tab', { name: 'Health' }).click();
  await page.getByRole('button', { name: 'Add a symptom' }).click();
  await page.getByLabel('What you noticed').fill('Sneezing');
  await page.getByRole('button', { name: 'Add symptom' }).click();
  await expect(page.locator('[data-area="sym"]').getByText('Sneezing')).toBeVisible();
  await waitSynced(page);
  const [symptom] = await pulled(page, 'symptomEntry');
  expect(symptom?.data).not.toHaveProperty('conditionId');
});
