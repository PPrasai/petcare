import { expect, test } from './support/test';
import type { Page } from './support/test';
import { addPet, signUp, waitSynced } from './support/app';
import {
  addCondition,
  addMedication,
  addSymptom,
  outboxRows,
  pick,
  pickMany,
  pickNew,
  pickerTrigger,
  segmentGroup,
  startIssue,
} from './support/controls';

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
    await expect(pickerTrigger(dialog, 'Part of')).toContainText('Not linked');
    await dialog.getByLabel('What you noticed').fill(description);
    await dialog.getByRole('button', { name: 'Add symptom' }).click();
    await expect(dialog).toBeHidden();
  }
  await expect(sym.getByRole('heading', { level: 3 })).toHaveCount(0);

  // Start an issue from the first one.
  await sym.getByRole('button', { name: 'Start an issue from Scratching the left ear' }).click();
  const issue = page.getByRole('dialog', { name: 'Add condition' });
  await expect(
    segmentGroup(issue, 'Type').getByRole('button', { name: 'Short-term issue' }),
  ).toHaveAttribute('aria-pressed', 'true');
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
  await pick(page, 'Part of', 'Scratching the left ear');
  await edit.getByRole('button', { name: 'Save changes' }).click();
  await expect(edit).toBeHidden();
  await expect(sym.getByRole('heading', { level: 3, name: 'Other symptoms' })).toHaveCount(0);

  // A medication for the issue.
  await meds.getByRole('button', { name: 'Add a medication' }).click();
  const med = page.getByRole('dialog', { name: 'Add medication' });
  await expect(pickerTrigger(med, 'For')).toContainText('Choose');
  await med.getByLabel('Medication', { exact: true }).fill('Ear drops');
  await med.getByLabel('Time', { exact: true }).fill('09:00');
  // The issue and the symptom it was started from share a name: the issue's option carries its kind.
  await pickMany(page, 'For', [/^Scratching the left ear\s*Short-term issue$/]);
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

const area = (page: Page, name: 'sym' | 'cond' | 'meds') => page.locator(`[data-area="${name}"]`);

/** The focused element of a dialog, by its accessible name (a level's first empty field, UQ-10). */
const focusedIn = (dialog: ReturnType<Page['locator']>) => dialog.locator(':focus');

/**
 * SPEC-petcare-003 5.10.4 S3-4: Medication, For, "+ Add new symptom 'scabs'", Part of, "+ Add new issue 'Skin
 * disease'", Save x3. With `focus` it asserts, at each level, the field that holds focus on opening.
 */
async function twoDeep(page: Page, focus: boolean): Promise<void> {
  await area(page, 'meds').getByRole('button', { name: 'Add a medication' }).click();
  const med = page.getByRole('dialog', { name: 'Add medication' });
  if (focus) await expect(focusedIn(med)).toHaveAccessibleName(/^Medication$/);
  await med.getByLabel('Medication', { exact: true }).fill('Skin cream');
  await med.getByLabel('Time', { exact: true }).fill('09:00');

  await pickNew(page, 'For', 'scabs', 'symptom');
  const symptom = page.getByRole('dialog', { name: 'Add symptom' });
  await expect(symptom).toBeVisible();
  // The date and the description (the typed words) are filled: the first empty field is Severity, a segmented
  // group, whose first button holds focus.
  if (focus)
    await expect(
      segmentGroup(symptom, 'Symptom severity').getByRole('button').first(),
    ).toBeFocused();
  await expect(symptom.getByLabel('What you noticed')).toHaveValue('scabs');

  await pickNew(page, 'Part of', 'Skin disease');
  const issue = page.getByRole('dialog', { name: 'Add condition' });
  await expect(issue).toBeVisible();
  // Type (issue) and the name are filled: the first empty field is Severity, a segmented
  // group, whose first button holds focus.
  if (focus)
    await expect(segmentGroup(issue, 'Severity').getByRole('button').first()).toBeFocused();
  await expect(issue.getByLabel('Condition name')).toHaveValue('Skin disease');
  await issue.getByRole('button', { name: 'Add condition' }).click();
  await expect(issue).toBeHidden();
  // Save fills the field below and focuses its trigger.
  await expect(pickerTrigger(page, 'Part of')).toBeFocused();
  await expect(pickerTrigger(page, 'Part of')).toContainText('Skin disease');

  await symptom.getByRole('button', { name: 'Add symptom' }).click();
  await expect(symptom).toBeHidden();
  await expect(pickerTrigger(page, 'For')).toBeFocused();
  await expect(page.getByRole('list', { name: 'For' })).toContainText('scabs');

  await med.getByRole('button', { name: 'Add medication' }).click();
  await expect(med).toBeHidden();
}

test('S3-4 online: each nested level opens on its first empty field and each Save fills the field below', async ({
  page,
}) => {
  await signUp(page, 'deep-on');
  await addPet(page, 'Momo');
  await page.getByRole('tab', { name: 'Health' }).click();
  await twoDeep(page, true);
  await expect(area(page, 'meds').getByText('For: scabs')).toBeVisible();
  await expect(
    area(page, 'cond').getByText(/Short-term issue · 1 symptom · 1 medication/),
  ).toBeVisible();
});

test('S3-4 offline: a two-deep add from For syncs as condition, symptom, medication with zero conflicts', async ({
  page,
  context,
}) => {
  await signUp(page, 'deep-off');
  await addPet(page, 'Momo');
  await page.getByRole('tab', { name: 'Health' }).click();
  await waitSynced(page);
  await context.setOffline(true);

  await twoDeep(page, false);
  const rows = (await outboxRows(page)).filter((r) =>
    ['condition', 'symptomEntry', 'medication'].includes(r.type),
  );
  expect(rows.map((r) => `${r.type}:${r.op}`)).toEqual([
    'condition:create',
    'symptomEntry:create',
    'medication:create',
  ]);

  await context.setOffline(false);
  await waitSynced(page);
  const pull = await (await page.request.get('/api/sync/pull')).json();
  expect(pull.conflicts ?? []).toEqual([]);
  const [condition] = await pulled(page, 'condition');
  const [symptom] = await pulled(page, 'symptomEntry');
  const [medication] = await pulled(page, 'medication');
  expect(condition?.data.name).toBe('Skin disease');
  expect(symptom?.data.conditionId).toBe(condition?.id);
  expect(medication?.data.symptomIds).toEqual([symptom?.id]);
});

test('S3-4 edit path: the For update is appended after the new symptom create, with zero conflicts', async ({
  page,
  context,
}) => {
  await signUp(page, 'deep-edit');
  await addPet(page, 'Momo');
  await page.getByRole('tab', { name: 'Health' }).click();
  await addMedication(page, 'Ear drops');
  await waitSynced(page);
  await context.setOffline(true);

  // An unsent Dose edit first, then For -> "+ Add new symptom" -> Save x2.
  const meds = area(page, 'meds');
  const edit = page.getByRole('dialog', { name: 'Edit medication' });
  await meds.getByRole('button', { name: /^Edit Ear drops/ }).click();
  await edit.getByLabel('Dose', { exact: true }).fill('10');
  await edit.getByRole('button', { name: 'Save changes' }).click();
  await expect(edit).toBeHidden();

  await meds.getByRole('button', { name: /^Edit Ear drops/ }).click();
  await pickNew(page, 'For', 'scabs', 'symptom');
  const symptom = page.getByRole('dialog', { name: 'Add symptom' });
  await symptom.getByRole('button', { name: 'Add symptom' }).click();
  await expect(symptom).toBeHidden();
  await expect(page.getByRole('list', { name: 'For' })).toContainText('scabs');
  await edit.getByRole('button', { name: 'Save changes' }).click();
  await expect(edit).toBeHidden();

  const rows = (await outboxRows(page)).filter((r) =>
    ['medication', 'symptomEntry'].includes(r.type),
  );
  expect(rows.map((r) => `${r.type}:${r.op}`)).toEqual([
    'medication:update',
    'symptomEntry:create',
    'medication:update',
  ]);

  await context.setOffline(false);
  await waitSynced(page);
  const pull = await (await page.request.get('/api/sync/pull')).json();
  expect(pull.conflicts ?? []).toEqual([]);
  const [symptomRecord] = await pulled(page, 'symptomEntry');
  const [medication] = await pulled(page, 'medication');
  expect(medication?.data.symptomIds).toEqual([symptomRecord?.id]);
  expect(medication?.data.dose).toBe(10);
});

/** An open issue "Ear itch" with its symptom "Scratching the left ear", on a fresh pet's Health tab. */
async function earItch(page: Page, label: string): Promise<void> {
  await signUp(page, label);
  await addPet(page, 'Momo');
  await page.getByRole('tab', { name: 'Health' }).click();
  await addSymptom(page, 'Scratching the left ear');
  await startIssue(page, 'Scratching the left ear', 'Ear itch');
  await expect(
    area(page, 'sym').getByRole('heading', { level: 3, name: 'Ear itch' }),
  ).toBeVisible();
}

test('S3-2: a medication for a symptom counts once in its issue and is named in the group line', async ({
  page,
}) => {
  await earItch(page, 'count');
  const sym = area(page, 'sym');
  const cond = area(page, 'cond');
  const meds = area(page, 'meds');

  // For only the symptom: the issue counts it, once; the group line names it.
  await addMedication(page, 'Ear drops', [/^Scratching the left ear/]);
  await expect(meds.getByText('For: Scratching the left ear')).toBeVisible();
  await expect(cond.getByText(/1 symptom · 1 medication$/)).toBeVisible();
  await expect(sym.getByText('Medications: Ear drops')).toHaveCount(1);

  // For the issue as well as its symptom: still once.
  await meds.getByRole('button', { name: /^Edit Ear drops/ }).click();
  const edit = page.getByRole('dialog', { name: 'Edit medication' });
  await pickMany(page, 'For', [/^Ear itch/]);
  await edit.getByRole('button', { name: 'Save changes' }).click();
  await expect(edit).toBeHidden();
  await expect(meds.getByText(/For: .*Ear itch/)).toBeVisible();
  await expect(cond.getByText(/1 symptom · 1 medication$/)).toBeVisible();
  await expect(sym.getByText('Medications: Ear drops')).toHaveCount(1);

  // Resolved: the count and the group line stay.
  await cond.getByRole('button', { name: 'Mark resolved: Ear itch' }).click();
  const ended = page.getByRole('dialog', { name: 'Ear itch is resolved' });
  await ended.getByRole('button', { name: 'Done' }).click();
  await expect(ended).toBeHidden();
  await expect(cond.getByText(/1 symptom · 1 medication$/)).toBeVisible();
  const resolved = sym.locator('details.disc').filter({ hasText: 'Resolved' });
  await expect(resolved).toBeVisible();
  if (!(await resolved.evaluate((el) => el.hasAttribute('open')))) {
    await resolved.locator('summary').click();
  }
  await expect(resolved.getByText('Medications: Ear drops')).toHaveCount(1);
});

test('S3-3: resolving an issue offers End today for medications linked to it or its symptoms, with Also for', async ({
  page,
}) => {
  await earItch(page, 'endtoday');
  const cond = area(page, 'cond');
  const meds = area(page, 'meds');
  await addCondition(page, 'Skin rash');
  await addMedication(page, 'Ear drops', [/^Ear itch/]);
  await addMedication(page, 'Ear wash', [/^Scratching the left ear/]);
  await addMedication(page, 'Ear balm', [/^Ear itch/, /^Skin rash/]);

  await cond.getByRole('button', { name: 'Mark resolved: Ear itch' }).click();
  const ended = page.getByRole('dialog', { name: 'Ear itch is resolved' });
  for (const name of ['Ear drops', 'Ear wash', 'Ear balm']) {
    await expect(ended.getByRole('button', { name: `End today: ${name}` })).toBeVisible();
  }
  // Only the medication that is also for another open condition says so.
  await expect(ended.getByText(/^Also for:/)).toHaveCount(1);
  await expect(ended.locator('li').filter({ hasText: 'Ear balm' })).toContainText(
    'Also for: Skin rash',
  );

  // Nothing ends by itself; Done returns focus to the resolved issue (UQ-10), never to the page.
  await ended.getByRole('button', { name: 'Done' }).click();
  await expect(ended).toBeHidden();
  await expect(meds.getByText('Finished')).toHaveCount(0);
  const back = page.locator('[data-condition-focus]:focus');
  await expect(back).toHaveCount(1);
  await expect(back).toContainText('Ear itch');
});

test('IF-024: after its first issue is deleted, a medication still shows its other links on every screen', async ({
  page,
}) => {
  await signUp(page, 'if024');
  await addPet(page, 'Momo');
  await page.getByRole('tab', { name: 'Health' }).click();
  const sym = area(page, 'sym');
  const cond = area(page, 'cond');
  const meds = area(page, 'meds');
  // Two conditions; whichever has the id that sorts first is A (the one the medication holds first, as
  // `conditionIds[0]` and the `conditionId` mirror). B gets a symptom; the medication is for A, B and that symptom.
  await addCondition(page, 'Ear itch');
  await addCondition(page, 'Skin rash');
  await waitSynced(page);
  const conditions = await pulled(page, 'condition');
  expect(conditions).toHaveLength(2);
  const [first, second] = [...conditions].sort((a, b) => (a.id < b.id ? -1 : 1));
  const gone = String(first?.data.name);
  const kept = String(second?.data.name);
  await addSymptom(page, 'Red patch', new RegExp(`^${kept}`));
  await addMedication(page, 'Ear drops', [/^Ear itch/, /^Skin rash/, /^Red patch/]);
  await expect(meds.getByText('Ear drops')).toBeVisible();

  await cond.getByRole('button', { name: `Delete ${gone}` }).click();
  await expect(cond.getByText(gone)).toHaveCount(0);

  // The medication is still live and still for what is left, on each of the four views.
  await expect(meds.getByText(new RegExp(`For: ${kept}, Red patch$`))).toBeVisible();
  await expect(cond.getByText(/1 symptom · 1 medication$/)).toBeVisible();
  await expect(sym.getByText('Medications: Ear drops')).toHaveCount(1);
  await cond.getByRole('button', { name: `Mark resolved: ${kept}` }).click();
  const ended = page.getByRole('dialog', { name: `${kept} is resolved` });
  await expect(ended.getByRole('button', { name: 'End today: Ear drops' })).toBeVisible();
});
