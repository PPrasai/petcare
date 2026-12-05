import AxeBuilder from '@axe-core/playwright';
import type { Page } from '@playwright/test';
import { forEachCell, walkScreens } from './support/matrix';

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
async function labelInName(page: Page): Promise<string[]> {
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
    }
    return bad;
  }, SCOPE);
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
