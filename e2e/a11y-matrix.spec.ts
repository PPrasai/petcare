import { mkdir, writeFile } from 'node:fs/promises';
import AxeBuilder from '@axe-core/playwright';
import type { Page } from './support/test';
import { expect, test } from './support/test';
import {
  A11Y_THEMES,
  WIDTHS,
  cellMode,
  cellScheme,
  forEachCell,
  open,
  setAccountTheme,
  walkScreens,
} from './support/matrix';
import type { Cell } from './support/matrix';
import { signUp } from './support/app';
import { healthWithContacts, leaveStoredStack } from './support/controls';

// QA-39 (and the per-screen part of QA-09): axe on every screen state in support/screens.ts, at
// 390, 900 and 1280 px, in light and dark. A failure names its cell, for example `S-18@390/dark`.
// The routed page, open sheets and dialogs, the account pages and the app chrome.
const SCOPE = [
  'main',
  'dialog[open]',
  '.authwrap',
  '.public',
  '.demo',
  '.nav',
  '.topbar',
  '.side',
  '.toast',
];

/**
 * WCAG 2.5.3 Label in Name: every visible button or link with an aria-label must start with, or
 * at least contain, its visible text ("Mark resolved: Ear itch" for the text "Mark resolved").
 */
async function labelInName(page: Page, scopes: string[] = SCOPE): Promise<string[]> {
  return page.evaluate((scope) => {
    const norm = (x: string) => x.replace(/\s+/g, ' ').trim().toLowerCase();
    const bad: string[] = [];
    for (const root of document.querySelectorAll(scope.join(','))) {
      // Real buttons and links only. The phone's tap-to-edit row titles (`b[role="button"]`,
      // "Edit {date}" over a visible title) are a known, pre-existing gap, reported in DIS notes.
      for (const el of root.querySelectorAll<HTMLElement>('button[aria-label], a[aria-label]')) {
        if (el.getClientRects().length === 0 || el.closest('[aria-hidden="true"], [inert]'))
          continue;
        const text = norm(el.innerText ?? '');
        const label = norm(el.getAttribute('aria-label') ?? '');
        if (/[\p{L}\p{N}]/u.test(text) && !label.includes(text))
          bad.push(`label-in-name: "${text}" is not in "${label}"`);
      }
      // S2-7 (UQ-09): a picker trigger is named by ids, "<field label> <value>": the name starts with the field
      // label (the first id's text) and holds the visible text.
      for (const el of root.querySelectorAll<HTMLElement>('button[aria-labelledby]')) {
        if (el.getClientRects().length === 0 || el.closest('[aria-hidden="true"], [inert]'))
          continue;
        const ids = (el.getAttribute('aria-labelledby') ?? '').split(/\s+/).filter(Boolean);
        const texts = ids.map((id) => norm(document.getElementById(id)?.textContent ?? ''));
        const name = texts.join(' ').trim();
        const text = norm(el.innerText ?? '');
        if (!texts[0]) bad.push(`label-in-name: the first id of "${ids.join(' ')}" has no text`);
        else if (!name.startsWith(texts[0]))
          bad.push(`label-in-name: "${name}" does not start with its label`);
        if (/[\p{L}\p{N}]/u.test(text) && !name.includes(text))
          bad.push(`label-in-name: "${text}" is not in "${name}"`);
      }
      // An action option ("+ Add new vet") is named by its text: an aria-label must hold it.
      for (const el of root.querySelectorAll<HTMLElement>('[role="option"][data-action]')) {
        if (el.getClientRects().length === 0 || el.closest('[aria-hidden="true"], [inert]'))
          continue;
        const text = norm(el.innerText ?? '');
        const label = norm(el.getAttribute('aria-label') ?? text);
        if (!/[\p{L}\p{N}]/u.test(text)) bad.push('label-in-name: an action option has no text');
        else if (!label.includes(text)) bad.push(`label-in-name: "${text}" is not in "${label}"`);
      }
    }
    return bad;
  }, scopes);
}

forEachCell('axe', (cell, browser) =>
  walkScreens(cell, browser, async (page) => {
    const results = await new AxeBuilder({ page })
      .include(SCOPE)
      .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
      // WCAG 2.5.3 Label in Name is an axe experimental rule. It is enabled here by id, but on the
      // real pages it never evaluated anything (no pass, no violation, in any of the 103 states, even
      // with the old "Mark Ear itch resolved" labels), so labelInName below is the check that bites.
      .options({ rules: { 'label-content-name-mismatch': { enabled: true } } })
      .analyze();
    const mismatched = await labelInName(page);
    return [
      ...mismatched,
      ...results.violations
        .filter((v) => v.impact === 'serious' || v.impact === 'critical')
        .map((v) => `${v.id} (${v.impact}): ${v.nodes.map((n) => n.target.join(' ')).join(' | ')}`),
    ];
  }),
);

// SPEC-petcare-003 §5.11.2 T1-7 (UQ-12): a cell is what its name says. Each look is opened on the device scheme
// of its look, signed out and signed in, at a time of day that Time of day would give another look.
test.describe('T1-7: a cell named for each of the four looks shows that look on its device scheme', () => {
  for (const theme of A11Y_THEMES) {
    test(`@390/${theme}`, async ({ browser }) => {
      const cell: Cell = { width: WIDTHS[0], theme, label: `390/${theme}` };
      // 23:00 for the light looks, 12:00 for the dark ones: never the look the clock would pick.
      const hour = cellScheme(theme) === 'light' ? '23' : '12';
      const { context, page, net } = await open(browser, cell, {
        fixedTime: `2026-12-08T${hour}:00:00Z`,
      });
      // open() starts a trace on the context; keep it, with the network log and Chromium's own
      // performance trace (what the page's main thread ran), when this test fails (DEF-059).
      const chromium = browser.browserType().name() === 'chromium';
      if (chromium) await browser.startTracing(page, { screenshots: true });
      let failed = true;
      try {
        await page.goto('/sign-in');
        await expect(page.getByRole('button', { name: 'Try the demo' })).toBeVisible();
        for (const where of ['signed out', 'signed in']) {
          if (where === 'signed in') {
            await signUp(page, 'cells');
            await setAccountTheme(page, cellMode(theme), theme);
          }
          await expect(page.locator('html'), `${cell.label} ${where}`).toHaveAttribute(
            'data-theme',
            theme,
          );
          const dark = await page.evaluate(
            () => matchMedia('(prefers-color-scheme: dark)').matches,
          );
          expect(dark ? 'dark' : 'light', `${cell.label} ${where}: the device scheme`).toBe(
            cellScheme(theme),
          );
        }
        failed = false;
      } finally {
        const base = `test-results/T1-7-${cell.label.replace('/', '-')}-${test.info().repeatEachIndex}`;
        const performance = chromium ? await browser.stopTracing().catch(() => null) : null;
        if (failed) {
          await mkdir('test-results', { recursive: true });
          await writeFile(`${base}-net.txt`, `${net.lines.join('\n')}\n`).catch(() => undefined);
          if (performance)
            await writeFile(`${base}-performance.json`, performance).catch(() => undefined);
        }
        await context.tracing
          .stop(failed ? { path: `${base}-trace.zip` } : undefined)
          .catch(() => undefined);
        await context.close();
      }
    });
  }
});

// SPEC-petcare-003 5.10.3 S2-15 (UQ-09, UQ-18): the unsaved-form notice is a status, like the update banner, and its
// buttons are named by their visible text. The no-count rule of its text is check-i18n's (QA-59).
test('S2-15: the unsaved-form notice is a status whose buttons are named by their text', async ({
  page,
  context,
}) => {
  await healthWithContacts(page, 'a11y-notice', ['Dr. Rai']);
  await leaveStoredStack(page);
  await page.close();

  const launched = await context.newPage();
  await launched.goto('/');
  const notice = launched.getByRole('status').filter({ hasText: 'You have an unsaved form.' });
  await expect(notice).toBeVisible();
  await expect(notice).toHaveAttribute('role', 'status');
  await expect(notice.getByRole('button', { name: 'Resume', exact: true })).toBeVisible();
  await expect(notice.getByRole('button', { name: 'Discard', exact: true })).toBeVisible();
  expect(await labelInName(launched, [...SCOPE, '.banner', '[role="status"]'])).toEqual([]);
});
