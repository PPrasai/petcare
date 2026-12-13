import { expect, test } from './support/test';
import type { Page } from './support/test';
import { addPet, signUp } from './support/app';
import { settleAnimations, slowAnimations } from './support/motion';

// PR 4, M4-4 and M4-5 (SPEC-petcare-003 5.12.4, QA-79): the route crossfade. A path change makes one
// View Transition that animates the content only; a search-only change makes none; without support,
// navigation still works.
test.use({ reducedMotion: 'no-preference', viewport: { width: 390, height: 844 } });

interface Spy {
  calls: number;
  anims: { pseudo: string; keys: string[] }[];
}
declare global {
  interface Window {
    __vt: Spy;
  }
}

/** Counts `startViewTransition` calls and, on `ready`, records each `::view-transition` animation. */
function installSpy() {
  const spy: Spy = { calls: 0, anims: [] };
  window.__vt = spy;
  const original = Document.prototype.startViewTransition;
  if (typeof original !== 'function') return;
  Document.prototype.startViewTransition = function (
    this: Document,
    ...args: Parameters<typeof original>
  ) {
    spy.calls += 1;
    const transition = original.apply(this, args);
    transition.ready.then(
      () => {
        for (const a of document.getAnimations()) {
          const effect = a.effect as KeyframeEffect | null;
          const pseudo = effect?.pseudoElement;
          if (!effect || !pseudo || !pseudo.startsWith('::view-transition')) continue;
          const keys = new Set<string>();
          for (const frame of effect.getKeyframes()) {
            for (const key of Object.keys(frame)) {
              if (!['offset', 'easing', 'composite', 'computedOffset'].includes(key)) keys.add(key);
            }
          }
          spy.anims.push({ pseudo, keys: [...keys] });
        }
      },
      () => undefined,
    );
    return transition;
  } as typeof original;
}

const reset = (page: Page) =>
  page.evaluate(() => {
    window.__vt.calls = 0;
    window.__vt.anims = [];
  });
const calls = (page: Page) => page.evaluate(() => window.__vt.calls);
const bar = (page: Page) => page.getByRole('navigation', { name: 'Main' });

/** A path change: one call, and only the content group animates, with opacity and transform. */
async function expectContentOnly(page: Page) {
  await expect.poll(() => calls(page)).toBe(1);
  await expect.poll(() => page.evaluate(() => window.__vt.anims.length)).toBeGreaterThan(0);
  const { anims } = await page.evaluate(() => window.__vt);
  for (const { pseudo } of anims) {
    expect(pseudo).toContain('(content)');
    expect(pseudo).not.toMatch(/\((root|nav|toast)\)/);
  }
  const incoming = anims.find((a) => a.pseudo === '::view-transition-new(content)');
  expect(incoming?.keys).toEqual(expect.arrayContaining(['opacity', 'transform']));
}

test('M4-4: a path change crossfades the content only, and nothing under reduce', async ({
  page,
}) => {
  await page.addInitScript(installSpy);
  await signUp(page, 'routes');
  await addPet(page, 'Momo');
  await addPet(page, 'Zuzu');
  await settleAnimations(page);

  // A bottom-bar link, with the transition slowed so the bar can be read in the middle of it.
  await reset(page);
  const restore = await slowAnimations(page);
  await bar(page).getByRole('link', { name: 'Emergency', exact: true }).click();
  await expectContentOnly(page);
  expect(
    await page.evaluate(() =>
      getComputedStyle(document.querySelector('.nav') as Element).getPropertyValue(
        'view-transition-name',
      ),
    ),
  ).toBe('nav');
  await restore();
  await settleAnimations(page);

  // Back is one call too (the browser has not animated it).
  await reset(page);
  await page.goBack();
  await expect(page).not.toHaveURL(/\/emergency/);
  await expectContentOnly(page);
  await settleAnimations(page);
  expect(await calls(page)).toBe(1);

  // A profile tab change is not a path change.
  await reset(page);
  await page.getByRole('tab', { name: 'Health' }).click();
  await expect(page.getByRole('tab', { name: 'Health' })).toHaveAttribute('aria-selected', 'true');
  await settleAnimations(page);
  expect(await calls(page)).toBe(0);

  // Nor is `?pet=` on /emergency.
  await bar(page).getByRole('link', { name: 'Emergency', exact: true }).click();
  await expect(page).toHaveURL(/\/emergency/);
  await settleAnimations(page);
  const zuzu = page.getByRole('group', { name: 'Pet', exact: true }).getByRole('button', {
    name: 'Zuzu',
  });
  await expect(zuzu).toBeVisible();
  await reset(page);
  await page
    .getByRole('group', { name: 'Pet', exact: true })
    .getByRole('button', { name: 'Momo' })
    .click();
  await expect(page).toHaveURL(/\/emergency\?pet=/);
  await settleAnimations(page);
  expect(await calls(page)).toBe(0);

  // Under reduce, a path change makes no transition at all.
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await reset(page);
  await bar(page).getByRole('link', { name: 'Home', exact: true }).click();
  await expect(page).toHaveURL(/\/$/);
  await settleAnimations(page);
  expect(await calls(page)).toBe(0);
});

test('M4-5: navigation works without View Transition support', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.addInitScript(() => {
    // @ts-expect-error the property is deleted on purpose
    delete Document.prototype.startViewTransition;
  });
  await signUp(page, 'routes-none');
  await addPet(page, 'Momo');
  expect(await page.evaluate(() => typeof document.startViewTransition)).toBe('undefined');

  await bar(page).getByRole('link', { name: 'Emergency', exact: true }).click();
  await expect(page).toHaveURL(/\/emergency/);
  await bar(page).getByRole('link', { name: 'Home', exact: true }).click();
  await expect(page).toHaveURL(/\/$/);
  await page.goBack();
  await expect(page).toHaveURL(/\/emergency/);
  expect(await page.evaluate(() => typeof document.startViewTransition)).toBe('undefined');
  expect(errors).toEqual([]);
});
