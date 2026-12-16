import { expect, test } from './support/test';
import type { Browser, Locator, Page } from './support/test';
import { startSession } from './support/matrix';
import { settleAnimations } from './support/motion';

// QA-81, SPEC-petcare-003 §5.12.5 M5-1 (AC-245): the press and hover states of the component table
// (SPEC-petcare-004 §5.7.6). With `no-preference`, a held `.btn`, `.chip`, `.chk` and `.prow` differ from
// rest once their animations have settled; under `reduce` a held `.btn` and `.chk` have `transform: none`;
// with `hover: none` (a phone) hovering changes nothing; the `.chk` hit area is at least 44 x 44 at 390.
// WAVES S-49: any visible instance on a demo screen; the pointer leaves the element before `mouse.up`,
// so no click fires. No sleep: `settleAnimations` is the only wait (`#settled`).

test.use({ reducedMotion: 'no-preference', viewport: { width: 390, height: 844 } });

type Kind = '.btn' | '.chip' | '.chk' | '.prow';

/** Demo screens that hold each element, in the order tried; the last one is waited for. */
const SCREENS: Record<Kind, string[]> = {
  '.btn': ['/pets/new', '/'],
  '.chip': ['/emergency', '/pets/new'],
  '.chk': ['/'],
  '.prow': ['/'],
};

const KINDS = Object.keys(SCREENS) as Kind[];

async function enterDemo(browser: Browser, options: Parameters<Browser['newContext']>[0] = {}) {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, ...options });
  const page = await context.newPage();
  await startSession(page, 'demo');
  return { context, page };
}

/** The first visible instance of `kind` on the first demo screen that has one. */
async function visibleInstance(page: Page, kind: Kind): Promise<Locator> {
  const paths = SCREENS[kind];
  for (const [i, path] of paths.entries()) {
    await page.goto(path);
    // The content column is on every screen; the bottom bar is not (the add-pet form has none).
    await expect(page.locator('#content')).toBeVisible();
    const found = page.locator(kind).locator('visible=true').first();
    if (i === paths.length - 1) {
      await expect(found).toBeVisible();
      return found;
    }
    if ((await page.locator(kind).locator('visible=true').count()) > 0) return found;
  }
  throw new Error(`no ${kind} on any screen`);
}

async function centre(el: Locator) {
  await el.scrollIntoViewIfNeeded();
  const box = await el.boundingBox();
  if (!box) throw new Error('element has no box');
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
}

const look = (el: Locator) =>
  el.evaluate((node) => {
    const s = getComputedStyle(node);
    return { transform: s.transform, background: s.backgroundColor };
  });

/** Rest, then pointer held down on the element, settled. The pointer is released off the element. */
async function held(page: Page, el: Locator) {
  const { x, y } = await centre(el);
  await page.mouse.move(1, 1);
  await settleAnimations(page);
  const rest = await look(el);
  await page.mouse.move(x, y);
  await page.mouse.down();
  await settleAnimations(page);
  const pressed = await look(el);
  await page.mouse.move(1, 1);
  await page.mouse.up();
  return { rest, pressed };
}

/** Hover only: the state after moving onto the element, settled, against rest. */
async function hovered(page: Page, el: Locator) {
  const { x, y } = await centre(el);
  await page.mouse.move(1, 1);
  await settleAnimations(page);
  const rest = await look(el);
  await page.mouse.move(x, y);
  await settleAnimations(page);
  const over = await look(el);
  await page.mouse.move(1, 1);
  return { rest, over };
}

test('M5-1: press and hover states show, never scale under reduce, and no hover on touch', async ({
  page,
  browser,
}) => {
  await test.step('no-preference: a held element differs from rest', async () => {
    await startSession(page, 'demo');
    for (const kind of KINDS) {
      const { rest, pressed } = await held(page, await visibleInstance(page, kind));
      const changed =
        rest.transform !== pressed.transform || rest.background !== pressed.background;
      expect(
        changed,
        `${kind}: rest ${JSON.stringify(rest)}, held ${JSON.stringify(pressed)}`,
      ).toBe(true);
    }
  });

  await test.step('.chk hit area at 390 is at least 44 x 44 over its ::after overhang', async () => {
    const chk = await visibleInstance(page, '.chk');
    await chk.scrollIntoViewIfNeeded();
    // While the route crossfade runs, `elementFromPoint` answers with the root: probe once it has settled.
    await settleAnimations(page);
    const hit = await chk.evaluate((node) => {
      const r = node.getBoundingClientRect();
      const pad = 16;
      let minX = Infinity;
      let minY = Infinity;
      let maxX = -Infinity;
      let maxY = -Infinity;
      for (let y = Math.floor(r.top - pad); y <= Math.ceil(r.bottom + pad); y++) {
        for (let x = Math.floor(r.left - pad); x <= Math.ceil(r.right + pad); x++) {
          const at = document.elementFromPoint(x, y);
          if (at && node.contains(at)) {
            minX = Math.min(minX, x);
            maxX = Math.max(maxX, x + 1);
            minY = Math.min(minY, y);
            maxY = Math.max(maxY, y + 1);
          }
        }
      }
      return { width: maxX - minX, height: maxY - minY };
    });
    expect(hit.width).toBeGreaterThanOrEqual(44);
    expect(hit.height).toBeGreaterThanOrEqual(44);
  });

  await test.step('reduce: a held .btn and .chk have transform none', async () => {
    const { context, page: reduced } = await enterDemo(browser, { reducedMotion: 'reduce' });
    try {
      expect(
        await reduced.evaluate(() => matchMedia('(prefers-reduced-motion: reduce)').matches),
      ).toBe(true);
      for (const kind of ['.btn', '.chk'] as const) {
        const { pressed } = await held(reduced, await visibleInstance(reduced, kind));
        expect(pressed.transform, `${kind} held under reduce`).toBe('none');
      }
    } finally {
      await context.close();
    }
  });

  await test.step('hover: none (isMobile, hasTouch): hovering changes nothing', async () => {
    const { context, page: touch } = await enterDemo(browser, {
      isMobile: true,
      hasTouch: true,
      reducedMotion: 'no-preference',
    });
    try {
      expect(await touch.evaluate(() => matchMedia('(hover: none)').matches)).toBe(true);
      for (const kind of KINDS) {
        const { rest, over } = await hovered(touch, await visibleInstance(touch, kind));
        expect(over, `${kind} hovered with hover: none`).toEqual(rest);
      }
    } finally {
      await context.close();
    }
  });
});
