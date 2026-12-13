import { expect, test } from './support/test';
import type { Locator, Page } from './support/test';
import { addPet, signUp } from './support/app';
import { holdAnimations, playAnimations, settleAnimations } from './support/motion';

// PR 4, M4-1 (SPEC-petcare-003 5.12.4, QA-79): a removed row leaves with an exit, a key that comes back
// keeps its node, and focus lands where it lands under reduced motion.
test.use({ reducedMotion: 'no-preference' });

const NAMES = ['Alpha', 'Beta', 'Gamma'];

/** A pet with three vaccinations on Health; returns the list of vaccination rows. */
async function openHealth(page: Page, label: string) {
  await signUp(page, label);
  await addPet(page, 'Momo');
  await page.getByRole('tab', { name: 'Health' }).click();
  for (const name of NAMES) {
    await page.getByRole('button', { name: 'Add a vaccination' }).click();
    await page.getByLabel('Vaccine', { exact: true }).fill(name);
    await page.getByRole('button', { name: 'Add vaccination' }).click();
    await expect(list(page).locator('li.line', { hasText: name })).toHaveCount(1);
  }
  await settleAnimations(page);
}

// A leaving row is aria-hidden, so the list is found by its label and the rows by class, not by role.
const list = (page: Page) => page.locator('ul[aria-label="Vaccinations"]');
const rowOf = (page: Page, name: string) => list(page).locator('li.line', { hasText: name });
const deleteButton = (page: Page, name: string) =>
  page.getByRole('button', { name: `Delete ${name}` });
const topOf = async (row: Locator) => {
  const box = await row.boundingBox();
  if (!box) throw new Error('the row has no box');
  return box.y;
};
/** The live toast's Undo (a leaving toast copy is inert and has its own buttons). */
const undo = (page: Page) =>
  page.locator('.toast:not(.leaving)').getByRole('button', { name: 'Undo' });

/** What `document.activeElement` is, in words that do not depend on the run. */
const focusNow = (page: Page) =>
  page.evaluate(() => {
    const el = document.activeElement;
    return {
      tag: el?.tagName ?? null,
      label: el?.getAttribute('aria-label') ?? null,
      text: el === document.body ? null : (el?.textContent ?? '').trim().slice(0, 40),
      insideLeaving: el?.closest('.leaving') !== null && el?.closest('.leaving') !== undefined,
    };
  });

test('M4-1: a deleted row leaves with an exit, Undo keeps its node, and focus lands as under reduce', async ({
  page,
  browser,
}) => {
  await openHealth(page, 'rows');

  // The first delete: the row is leaving, inert and hidden from assistive technology.
  const alpha = rowOf(page, 'Alpha');
  const alphaNode = await alpha.elementHandle();
  if (!alphaNode) throw new Error('the Alpha row has no node');
  await deleteButton(page, 'Alpha').click();
  const leaving = list(page).locator('li.line.leaving');
  await expect(leaving).toHaveCount(1);
  await expect(leaving).toContainText('Alpha');
  await expect(leaving).toHaveAttribute('aria-hidden', 'true');
  expect(await leaving.evaluate((el) => (el as HTMLElement).inert)).toBe(true);

  // Hold the exit (and the rows' slide), press Undo through it, then check the key and its node.
  await holdAnimations(list(page), true);
  await undo(page).click({ force: true });
  await expect(rowOf(page, 'Alpha')).toHaveCount(1);
  await expect(list(page).locator('li.line.leaving')).toHaveCount(0);
  await expect(rowOf(page, 'Alpha')).not.toHaveAttribute('aria-hidden', 'true');
  expect(
    await alphaNode.evaluate(
      (el) =>
        el.isConnected &&
        !el.classList.contains('leaving') &&
        !(el as HTMLElement).inert &&
        el.getAttribute('aria-hidden') !== 'true',
    ),
  ).toBe(true);
  await playAnimations(list(page), true);
  await settleAnimations(page);

  // A second delete runs to the end: the rows below land on their final y.
  const betaTop = await topOf(rowOf(page, 'Beta'));
  await deleteButton(page, 'Beta').click();
  await expect(list(page).locator('li.line.leaving')).toHaveCount(1);
  // Focus never waits on the exit: read it now, with the row still leaving.
  const focusMotion = await focusNow(page);
  expect(focusMotion.insideLeaving).toBe(false);
  await settleAnimations(page);
  await expect(list(page).locator('li.line.leaving')).toHaveCount(0);
  await expect(rowOf(page, 'Beta')).toHaveCount(0);
  const gammaTop = await topOf(rowOf(page, 'Gamma'));
  expect(gammaTop).toBeCloseTo(betaTop, 0);

  // The same delete under reduced motion, in a second account: the row goes at once.
  const context = await browser.newContext({ reducedMotion: 'reduce' });
  try {
    const other = await context.newPage();
    await openHealth(other, 'rows-reduce');
    await deleteButton(other, 'Beta').click();
    await expect(rowOf(other, 'Beta')).toHaveCount(0);
    const focusReduce = await focusNow(other);
    expect(focusMotion).toEqual(focusReduce);
  } finally {
    await context.close();
  }
});
