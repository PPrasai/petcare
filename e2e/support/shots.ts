import { mkdirSync, writeFileSync } from 'node:fs';
import { test } from '@playwright/test';
import type { Browser } from '@playwright/test';
import { A11Y_THEMES, forEachCell, walkScreens } from './matrix';
import type { Cell } from './matrix';

/**
 * The non-gating review pack (SPEC-petcare-003 §6.4): `pnpm shots` walks support/screens.ts at both
 * widths and themes and writes test-results/pebble-shots/<id>-<w>-<theme>.png, with an index.html
 * that puts each screen next to its mock screenshot from .aeom/design/screens/ when there is one.
 */
const OUT = 'test-results/pebble-shots';

/** The mock screenshot number of each screen that has one (SPEC-petcare-003 §5.1, column Mock). */
const MOCK: Record<string, string> = {
  'S-04 normal': '11-emergency',
  'S-04 lost': '12-emergency-lost',
  'S-09 chooser': '17-log-sheet',
  'S-09 weight': '18-log-weight',
  'S-10': '01-home',
  'S-11 overview': '02-profile-overview',
  'S-17': '06-more',
};

const slug = (id: string) => id.replaceAll(' ', '-');
const taken: { id: string; cell: Cell }[] = [];

test.beforeAll(() => mkdirSync(OUT, { recursive: true }));

const shoot = (cell: Cell, browser: Browser) =>
  walkScreens(
    cell,
    browser,
    async (page, screen) => {
      // Let the display font and any transition settle, so a capture is not mid-change.
      await page.evaluate(() => document.fonts.ready);
      await page.screenshot({
        path: `${OUT}/${slug(screen.id)}-${cell.width.w}-${cell.theme}.png`,
        fullPage: true,
      });
      taken.push({ id: screen.id, cell });
      return [];
    },
    // The 1920 x 1080 cell is not one of the matrix widths: it takes every state that has a desktop layout.
    cell.width.w === 1920 ? { include: (s) => s.widths?.includes(1280) ?? true } : {},
  );

// 390, 900 x 720 and 1280 x 720 come from the matrix; 1920 x 1080 is added for the desktop review.
forEachCell('shots', shoot);
for (const theme of A11Y_THEMES) {
  const cell: Cell = { width: { w: 1920, h: 1080, touch: false }, theme, label: `1920/${theme}` };
  test(`shots @${cell.label}`, async ({ browser }) => {
    test.setTimeout(900_000);
    await shoot(cell, browser);
  });
}

// PR 3 evidence (SPEC-petcare-003 5.11.7): with PR3_SHOTS_OUT set, every state is walked (later ones depend on earlier ones), only the four review screens are shot, at
// 390, 820 and 1280, in the four looks, as viewport shots named pr3-<name>-<width>-<look>.png in that folder.
const PR3_OUT = process.env.PR3_SHOTS_OUT;
const PR3_SCREENS: Record<string, string> = {
  'S-10 lost and news': 'home-lost-news',
  'S-11 passed away': 'passed-halo',
  'S-33 news': 'emergency',
  'S-25 appearance choose': 'settings-appearance',
};
const PR3_SIZES = [
  { w: 390, h: 844, touch: true },
  { w: 820, h: 1180, touch: true },
  { w: 1280, h: 800, touch: false },
] as const;
if (PR3_OUT) {
  for (const width of PR3_SIZES) {
    for (const theme of A11Y_THEMES) {
      const cell: Cell = { width, theme, label: `${width.w}/${theme}` };
      test(`pr3 shots @${cell.label}`, async ({ browser }) => {
        test.setTimeout(900_000);
        mkdirSync(PR3_OUT, { recursive: true });
        await walkScreens(
          cell,
          browser,
          async (page, screen) => {
            const name = PR3_SCREENS[screen.id];
            if (!name) return [];
            await page.evaluate(() => document.fonts.ready);
            await page.screenshot({
              path: `${PR3_OUT}/pr3-${name}-${width.w}-${theme}.png`,
            });
            return [];
          },
          // 820 is not a matrix width, so the default filter matched no state and the cell took no
          // shots. Below 860 px the layout is the phone's: walk the states the 390 cell walks.
          width.w === 820
            ? { include: (s) => (s.widths ?? [390, 900, 1280]).includes(390) }
            : {},
        );
      });
    }
  }
}

test.afterAll(() => {
  const ids = [...new Set(taken.map((s) => s.id))];
  const rows = ids.map((id) => {
    const cells = taken
      .filter((s) => s.id === id)
      .map(({ cell }) => {
        const mine = `${slug(id)}-${cell.width.w}-${cell.theme}.png`;
        const mock = MOCK[id];
        const theirs = mock
          ? `<figure><img src="../../.aeom/design/screens/${mock}-${cell.width.w}-${cell.theme}.png" alt="Mock ${mock}"><figcaption>mock</figcaption></figure>`
          : '';
        return `<div class="cell"><b>${cell.label}</b><div class="pair"><figure><img src="${mine}" alt="${id}"><figcaption>built</figcaption></figure>${theirs}</div></div>`;
      })
      .join('');
    return `<section><h2>${id}</h2>${cells}</section>`;
  });
  writeFileSync(
    `${OUT}/index.html`,
    `<!doctype html><meta charset="utf-8"><title>Pebble screens</title><style>body{font:14px system-ui;margin:20px}.pair{display:flex;gap:12px;align-items:flex-start}img{max-width:420px;border:1px solid #ccc}.cell{margin:0 0 16px}</style><h1>Pebble review pack</h1>${rows.join('')}`,
  );
});
