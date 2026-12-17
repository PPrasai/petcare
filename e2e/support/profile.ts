import { expect } from './test';
import type { Locator, Page } from './test';

/**
 * Shared helpers for the swipe neighbours (SPEC-petcare-003 §5.12.3). The selected pane is the only
 * `role="tabpanel"`; the neighbours are hidden, inert `.tabpane.neighbour[data-tab]` siblings.
 */

/** The selected tab panel: the only pane with `role="tabpanel"`. */
export const pane = (page: Page): Locator => page.getByRole('tabpanel');

/** The neighbour pane for one tab (hidden and inert unless a drag is showing it). */
export const neighbour = (page: Page, tab: string): Locator =>
  page.locator(`.tabpane.neighbour[data-tab="${tab}"]`);

/** The `data-tab` values of the neighbours rendered now, sorted. */
export async function neighbourTabs(page: Page): Promise<string[]> {
  const tabs = await page
    .locator('.tabpane.neighbour[data-tab]')
    .evaluateAll((els) => els.map((el) => el.getAttribute('data-tab') ?? ''));
  return tabs.sort();
}

/**
 * Waits until exactly `tabs` are rendered as neighbours. It waits on the DOM, never on a timer.
 * With `PETCARE_NEIGHBOURS_NOW` set it returns at once: the forced run puts the whole adjacent set in
 * the first render, so a spec that then finds a neighbour missing proves "first read" (AC-272).
 */
export async function waitForNeighbours(page: Page, tabs: readonly string[]): Promise<void> {
  if (process.env.PETCARE_NEIGHBOURS_NOW) return;
  const want = [...tabs].sort();
  await expect.poll(() => neighbourTabs(page), { message: 'neighbour tabs' }).toEqual(want);
}
