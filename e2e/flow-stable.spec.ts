import { expect, test } from './support/test';
import type { Locator, Page } from './support/test';
import { addPet, waitSynced } from './support/app';
import { appBaseURL } from './support/base-url';
import { enter, startSession } from './support/matrix';
import { settleAnimations } from './support/motion';
import { SCREENS } from './support/screens';

// QA-75 (UQ-04), SPEC-petcare-003 §5.12.1 M1-1 and M1-6, AC-186 and AC-191: a panel is one element at
// every width. Crossing 860 px and the content tiers (1280, 900, 820) keeps its node, its expando, its
// open or closed state and the text typed in it. Recipe `breakpoint-state` (ui-checks-playwright.md).

const HEIGHT = 900;

/**
 * Sets the width and waits for proof that the page took the new tier: the sidebar exists from 860 px, the
 * animations that follow the resize (the sidebar's width) have finished, and every `Flow` on the page is a
 * grid exactly when the content column is 600 px or wider (`Flow.tsx`: flat below 600, mid from 600, wide
 * from 960). The wait reads that state, not a number of frames (#settled, F-22).
 */
const resize = async (page: Page, width: number) => {
  await page.setViewportSize({ width, height: HEIGHT });
  await page.waitForFunction((w) => window.innerWidth === w, width);
  await expect(page.locator('.app[data-sidebar]')).toHaveCount(width >= 860 ? 1 : 0);
  await settleAnimations(page);
  await page.waitForFunction(() => {
    const main = document.getElementById('content');
    if (!(main instanceof HTMLElement)) return false;
    const style = getComputedStyle(main);
    const content =
      main.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
    const grid = matchMedia('(min-width: 860px)').matches && content >= 600;
    return [...document.querySelectorAll('.two[data-layout]:has(.fh)')].every(
      (flow) => flow.hasAttribute('data-flow') === grid,
    );
  });
};

type Marked = { __kept?: number };
const mark = (node: Locator) =>
  node.evaluate((el) => {
    (el as unknown as Marked).__kept = 42;
  });
const kept = (node: Locator) => node.evaluate((el) => (el as unknown as Marked).__kept);

/** 1280 -> 900 -> 820 -> 1280: the tiers `Flow` has (wide, mid, flat), and back. */
const STEPS = [900, 820, 1280] as const;

/** The first tab of a pet, opened at 1280 by its address, with its lazy chunk in. */
async function openTab(page: Page, petPath: string, tab: string, name: string) {
  await resize(page, 1280);
  await page.goto(`${petPath}?tab=${tab}`);
  await expect(page.getByRole('tab', { name, exact: true })).toHaveAttribute(
    'aria-selected',
    'true',
  );
  await expect(page.locator('[role="tabpanel"] [aria-busy="true"]')).toHaveCount(0);
}

test('M1-1: panels keep their nodes, state and typed text from 1280 to 900 to 820 and back', async ({
  page,
  browser,
}) => {
  // The demo pet. A phone row opens its profile; the address is then kept for every width.
  await page.setViewportSize({ width: 820, height: HEIGHT });
  await startSession(page, 'demo');
  await page.getByTestId('pet-row').filter({ hasText: 'Momo' }).click();
  await expect(page.getByRole('tablist')).toBeVisible();
  const petPath = new URL(page.url()).pathname;
  expect(petPath).toMatch(/^\/pets\/[^/]+$/);

  // Health: the history Disclosure of the measurements panel, closed.
  await test.step('Health: the closed history Disclosure in [data-area=meas]', async () => {
    await openTab(page, petPath, 'health', 'Health');
    const meas = page.locator("[data-area='meas']");
    const history = meas.locator('summary').filter({ hasText: 'All measurements' });
    await expect(history.or(meas.getByText('No measurements yet.'))).toBeVisible();
    if ((await history.count()) === 0) {
      // The demo pet has no measurement: add one, so the history Disclosure exists.
      await meas.getByRole('button', { name: 'Add a measurement' }).click();
      await page.getByLabel(/^Value/).fill('12.5');
      await page.getByRole('button', { name: 'Add measurement' }).click();
      await expect(history).toBeVisible();
    }
    const details = history.locator('xpath=..');
    // From 860 px a Disclosure starts open (AC-186); the user closes it.
    await expect(details, 'the history Disclosure starts open at 1280').toHaveJSProperty(
      'open',
      true,
    );
    await history.click();
    await expect(details).toHaveJSProperty('open', false);
    await mark(meas);
    for (const width of STEPS) {
      await resize(page, width);
      await expect(
        meas.locator('summary').filter({ hasText: 'All measurements' }).locator('xpath=..'),
        `history Disclosure at ${width}`,
      ).toHaveJSProperty('open', false);
      expect(await kept(meas), `meas node kept at ${width}`).toBe(42);
    }
  });

  // Overview: Up next.
  await test.step('Overview: [data-area=upnext] keeps its expando', async () => {
    await openTab(page, petPath, 'overview', 'Overview');
    const upnext = page.locator("[data-area='upnext']");
    await expect(upnext).toBeVisible();
    await mark(upnext);
    for (const width of STEPS) {
      await resize(page, width);
      expect(await kept(upnext), `upnext node kept at ${width}`).toBe(42);
    }
  });

  // Care: INC-petcare-002's "Add a preset" form inside Feeding, with text typed in its Food field.
  // Feeding is an open card at every width and is never closed (SPEC-003 §5.12.1 M1-1).
  await test.step("Care: the text typed in Feeding's Food field stays in the same input", async () => {
    await openTab(page, petPath, 'care', 'Care');
    const feeding = page.locator("[data-area='feeding']");
    await expect(feeding).toBeVisible();
    await feeding.getByRole('button', { name: 'Add a preset' }).click();
    const food = feeding.getByLabel('Food', { exact: true });
    await food.fill('Typed before resize');
    await mark(feeding);
    await mark(food);
    for (const width of STEPS) {
      await resize(page, width);
      await expect(food, `Food text at ${width}`).toHaveValue('Typed before resize');
      expect(await kept(feeding), `feeding node kept at ${width}`).toBe(42);
      expect(await kept(food), `Food input node kept at ${width}`).toBe(42);
    }
  });

  // S-33: the composer exists only with a link, and not in the demo: a signed-in account, in its own context.
  await test.step('S-33: the composer textarea is the same node, 1280 -> 900 -> 1280', async () => {
    const context = await browser.newContext({
      viewport: { width: 1280, height: HEIGHT },
      baseURL: appBaseURL(),
    });
    try {
      const account = await context.newPage();
      await startSession(account, 'account');
      await addPet(account, 'Momo');
      // An owner with a card, then the steps of `S-33 link created` (screens.ts) make the link.
      await account.goto('/emergency');
      await account.getByRole('button', { name: 'Set up card' }).click();
      await account.getByLabel('My name', { exact: true }).check();
      await account.getByLabel('Name to show').fill('Sam Owner');
      await account.getByRole('button', { name: 'Save card' }).click();
      await expect(account.locator('.toast').filter({ hasText: 'Saved.' })).toBeVisible();
      await waitSynced(account);
      const linked = SCREENS.find((s) => s.id === 'S-33 link created');
      if (!linked) throw new Error('screens.ts has no state S-33 link created');
      await enter(account, linked, browser);

      const composer = account.getByLabel('Leave a message for finders');
      await composer.fill('Typed before resize');
      await mark(composer);
      for (const width of [900, 1280] as const) {
        await resize(account, width);
        await expect(composer, `composer text at ${width}`).toHaveValue('Typed before resize');
        expect(await kept(composer), `composer node kept at ${width}`).toBe(42);
      }
    } finally {
      await context.close();
    }
  });
});

test('M1-6: at 1280 the last panel of each column grows and Visits is a card panel', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await startSession(page, 'demo');
  await page.getByTestId('pet-row').filter({ hasText: 'Momo' }).click();
  await expect(page.getByRole('tablist')).toBeVisible();
  const petPath = new URL(page.url()).pathname;

  /** The panels of each column, in order, with their computed flex-grow (a panel sits in its `.fh` host). */
  const columns = () =>
    page.evaluate(() =>
      [...document.querySelectorAll('.two[data-flow] > .col')].map((col) =>
        [...col.querySelectorAll(':scope > .fh > [data-area]')].map((panel) => ({
          area: panel.getAttribute('data-area'),
          grow: getComputedStyle(panel).flexGrow,
        })),
      ),
    );

  const lastGrows = async (tab: string, name: string) => {
    await openTab(page, petPath, tab, name);
    await expect(page.locator('.two[data-flow] > .col').first()).toBeVisible();
    const cols = (await columns()).filter((c) => c.length > 0);
    expect(cols.length, `${name}: the columns hold panels`).toBeGreaterThan(0);
    for (const col of cols) {
      expect(
        col.map((p) => p.grow),
        `${name}: ${col.map((p) => p.area).join(', ')}`,
      ).toEqual([...col.slice(0, -1).map(() => '0'), '1']);
    }
  };

  await test.step('Care: the last panel of each column grows', () => lastGrows('care', 'Care'));
  await test.step('Health: the last panel of each column grows', () =>
    lastGrows('health', 'Health'));

  await test.step('Health: Visits is a card panel with an h2 and the count', async () => {
    const visits = page.locator("details.disc.dcard[data-area='visits']");
    await expect(visits).toHaveCount(1);
    const summary = visits.locator(':scope > summary');
    await expect(summary.getByRole('heading', { level: 2, name: /Vet visits/ })).toBeVisible();
    // The count after the title, '· N' (list.groupCount), open or closed.
    await expect(summary).toContainText(/· \d+/);
    // It sits in its grid area: a panel of a column host, inside the grid.
    expect(
      await visits.evaluate((el) => {
        const host = el.parentElement;
        const col = host?.parentElement;
        const grid = col?.parentElement;
        const box = el.getBoundingClientRect();
        const room = grid?.getBoundingClientRect();
        return {
          host: host?.classList.contains('fh') ?? false,
          col: col?.classList.contains('col') ?? false,
          grid: grid?.matches('.two[data-flow]') ?? false,
          inside:
            room !== undefined &&
            box.left >= room.left - 1 &&
            box.right <= room.right + 1 &&
            box.top >= room.top - 1 &&
            box.bottom <= room.bottom + 1,
        };
      }),
    ).toEqual({ host: true, col: true, grid: true, inside: true });

    // Visits is not last in its column at any width, so its own `flex-grow` is 0 with or without the closed
    // override. Make its host the last of its column (the `data-last` mark `Flow` sets) and read the computed
    // value in the same step, so the override is what is under test (F-23); the mark is put back at once.
    const asLast = () =>
      visits.evaluate((el) => {
        const host = el.parentElement;
        if (!host) throw new Error('Visits has no host');
        const had = host.hasAttribute('data-last');
        host.setAttribute('data-last', '');
        const grow = getComputedStyle(el).flexGrow;
        if (!had) host.removeAttribute('data-last');
        return grow;
      });
    expect(await asLast(), 'open and last: the card grows').toBe('1');
    // A closed panel does not grow, even as the last of its column.
    await summary.click();
    await expect(visits).toHaveJSProperty('open', false);
    await expect(visits).toHaveCSS('flex-grow', '0');
    expect(await asLast(), 'closed and last: the card does not grow').toBe('0');
    // The count stays when it is closed.
    await expect(summary).toContainText(/· \d+/);
  });
});
