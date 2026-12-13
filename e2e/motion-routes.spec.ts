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
  // The count is read again after the settle: the link made one call and no late second one (F-26).
  expect(await calls(page), 'the bottom-bar link makes 1 call, and still 1 once settled').toBe(1);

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

// M3-1b (F-18, SPEC-petcare-003 5.12.3, SPEC-petcare-004 5.7.6): a tab tap or an arrow key slides the new pane in
// from the side of the old tab. `.tabpane[data-enter='start' | 'end']` plays `pane-in-start` or `pane-in-end`
// (and the bar's own `data-enter` follows); under reduce, only `pane-fade`.
test('M3: a tab tap and an arrow key slide the pane in from the side of the old tab', async ({
  page,
}) => {
  await signUp(page, 'enter');
  await addPet(page, 'Momo');
  const pane = page.getByRole('tabpanel');
  const tabs = page.getByRole('tablist');
  const tab = (name: string) => page.getByRole('tab', { name, exact: true });
  await expect(tab('Overview')).toHaveAttribute('aria-selected', 'true');
  await settleAnimations(page);

  const entering = () =>
    pane.evaluate((el) => ({
      enter: el.getAttribute('data-enter'),
      animations: el
        .getAnimations()
        .filter((a): a is CSSAnimation => a instanceof CSSAnimation)
        .map((a) => a.animationName),
    }));

  /** Runs `change` with the exit of the slide slowed, so the animation is still running when it is read. */
  const slid = async (change: () => Promise<void>, selected: string) => {
    const restore = await slowAnimations(page);
    try {
      await change();
      await expect(tab(selected)).toHaveAttribute('aria-selected', 'true');
      return {
        pane: await entering(),
        bar: await tabs.getAttribute('data-enter'),
      };
    } finally {
      await restore();
      await settleAnimations(page);
    }
  };

  // A tap on a tab to the right of the old one: the pane comes in from the start side.
  const forward = await slid(() => tab('Health').click(), 'Health');
  expect(forward.pane).toEqual({ enter: 'start', animations: ['pane-in-start'] });
  expect(forward.bar, 'the tab bar follows the pane').toBe('start');

  // A tap back: from the end side.
  const back = await slid(() => tab('Overview').click(), 'Overview');
  expect(back.pane).toEqual({ enter: 'end', animations: ['pane-in-end'] });
  expect(back.bar).toBe('end');

  // An arrow key moves to the next tab and slides the same way as a tap.
  await tab('Overview').focus();
  const arrow = await slid(() => page.keyboard.press('ArrowRight'), 'Health');
  expect(arrow.pane).toEqual({ enter: 'start', animations: ['pane-in-start'] });

  // Under reduce the pane only fades: no slide keyframes.
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const reduced = await slid(() => tab('Overview').click(), 'Overview');
  expect(reduced.pane).toEqual({ enter: 'end', animations: ['pane-fade'] });
});
