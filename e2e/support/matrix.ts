import { mkdir, writeFile } from 'node:fs/promises';
import { expect, test } from './test';
import type { Browser, BrowserContext, Page } from './test';
import { signUp } from './app';
import { SCREENS } from './screens';
import type { Screen, Session } from './screens';
import { appBaseURL } from './base-url';

/** The widths and themes every screen state is checked at (SPEC-petcare-003 §6.2). */
export const WIDTHS = [
  { w: 390, h: 844, touch: true },
  { w: 900, h: 720, touch: false },
  { w: 1280, h: 720, touch: false },
] as const;
export const THEMES = ['light', 'dark'] as const;

export interface Size {
  w: number;
  h: number;
  touch: boolean;
}
export type Width = (typeof WIDTHS)[number];
export type Theme = (typeof THEMES)[number];
export interface Cell {
  width: Size;
  theme: Theme;
  /** For example `390/dark`. */
  label: string;
}

/**
 * Declares one test per width and theme. A failure names its cell. The theme comes from
 * `prefers-color-scheme`, with the user's Theme preference left at System.
 */
export function forEachCell(title: string, fn: (cell: Cell, browser: Browser) => Promise<void>) {
  for (const width of WIDTHS) {
    for (const theme of THEMES) {
      const cell: Cell = { width, theme, label: `${width.w}/${theme}` };
      test(`${title} @${cell.label}`, async ({ browser }) => {
        test.setTimeout(900_000);
        await fn(cell, browser);
      });
    }
  }
}

/** Options for a walk that is not one of the QA-39/40 matrix cells (QA-45 uses them). */
export interface WalkOptions {
  /** Which states to visit; the default is the states that exist at the cell's width. */
  include?: (screen: Screen) => boolean;
  /** Freezes the page clock and time zone, so data that depends on the time of day is stable. */
  fixedTime?: string;
}

/** What the walk saw on the network and in the service worker (DEF-030), kept in memory; written when a state fails. */
interface NetLog {
  /** The screen being entered or checked now. */
  current: string;
  lines: string[];
}

export async function open(
  browser: Browser,
  cell: Cell,
  options: WalkOptions = {},
): Promise<{ context: BrowserContext; page: Page; net: NetLog }> {
  const context = await browser.newContext({
    viewport: { width: cell.width.w, height: cell.width.h },
    hasTouch: cell.width.touch,
    colorScheme: cell.theme,
    reducedMotion: 'reduce',
    baseURL: appBaseURL(),
    ...(options.fixedTime ? { timezoneId: 'UTC', locale: 'en-US' } : {}),
  });
  if (options.fixedTime) await context.clock.setFixedTime(new Date(options.fixedTime));
  await context.addInitScript(() => {
    try {
      localStorage.setItem('petcare-theme', 'system');
    } catch {
      // No storage: the default is System anyway.
    }
  });
  // A click that cannot land fails after 15 s and names its screen, not after the whole test.
  context.setDefaultTimeout(15_000);
  // A trace of the walk, saved only when a state in it fails (see walkScreens).
  await context.tracing.start({ screenshots: true, snapshots: true });
  const net: NetLog = { current: '(start)', lines: [] };
  const note = (kind: string, text: string) =>
    net.lines.push(`${new Date().toISOString()} [${net.current}] ${kind} ${text}`);
  context.on('serviceworker', (worker) => note('serviceworker', worker.url()));
  context.on('console', (message) => {
    if (message.page() === null) note('sw-console', `${message.type()} ${message.text()}`);
  });
  const page = await context.newPage();
  page.on('requestfailed', (request) =>
    note('requestfailed', `${request.url()} ${request.failure()?.errorText ?? ''}`),
  );
  page.on('framenavigated', (frame) => {
    if (frame === page.mainFrame()) note('framenavigated', frame.url());
  });
  await page.emulateMedia({ colorScheme: cell.theme, reducedMotion: 'reduce' });
  return { context, page, net };
}

export async function startSession(page: Page, session: Session) {
  if (session === 'demo') {
    await page.goto('/sign-in');
    await page.getByRole('button', { name: 'Try the demo' }).click();
    await expect(page.getByRole('navigation', { name: 'Main' })).toBeVisible();
  } else if (session === 'account') {
    await signUp(page, 'matrix');
  }
}

/** Puts the page into the state a screen entry describes. */
export async function enter(page: Page, screen: Screen, browser: Browser) {
  // A state may leave the connection off or the sidebar choice stored; the next one starts clean.
  await page.context().setOffline(false);
  await page
    .evaluate(() => {
      localStorage.removeItem('pc:sidebar');
      // A form left dirty by one state shows no resume notice in the next (SPEC-petcare-003 5.10.8).
      for (const key of Object.keys(localStorage))
        if (key.startsWith('petcare-form-stack:')) localStorage.removeItem(key);
    })
    .catch(() => undefined);
  const path = typeof screen.path === 'function' ? await screen.path(browser) : screen.path;
  // A full load keeps the session (the demo and the account both survive a reload). A change of
  // the hash alone would not load the page again, so leave it first.
  if (new URL(page.url(), 'http://x').pathname === path.split('#')[0])
    await page.goto('about:blank');
  await page.goto(path);
  await screen.ready(page);
  await screen.open?.(page, browser);
}

/**
 * Walks every screen state that applies to the cell, one session at a time (a session is made
 * once per cell, not once per state), and calls `check` in each. Failures are collected, so one run
 * reports every `S-xx@390/dark` that is wrong.
 */
export async function walkScreens(
  cell: Cell,
  browser: Browser,
  check: (page: Page, screen: Screen) => Promise<string[]>,
  options: WalkOptions = {},
) {
  const problems: string[] = [];
  for (const session of ['none', 'demo', 'account'] as const) {
    const screens = SCREENS.filter(
      (s) =>
        s.session === session &&
        (options.include
          ? options.include(s)
          : (s.widths ?? [390, 900, 1280]).includes(cell.width.w)),
    );
    if (screens.length === 0) continue;
    const { context, page, net } = await open(browser, cell, options);
    const before = problems.length;
    try {
      await startSession(page, session);
      for (const screen of screens) {
        net.current = screen.id;
        try {
          await enter(page, screen, browser);
          for (const message of await check(page, screen)) {
            problems.push(`${screen.id}@${cell.label}: ${message}`);
          }
        } catch (error) {
          problems.push(`${screen.id}@${cell.label}: could not reach the state: ${String(error)}`);
        }
      }
    } finally {
      const failed = problems.length > before;
      const base = `test-results/${cell.label.replace('/', '-')}-${session}`;
      const file = `${base}-trace.zip`;
      if (failed) {
        await mkdir('test-results', { recursive: true });
        await writeFile(`${base}-net.txt`, `${net.lines.join('\n')}\n`).catch(() => undefined);
      }
      await context.tracing.stop(failed ? { path: file } : undefined).catch(() => undefined);
      await context.close();
    }
  }
  expect(problems, `${cell.label} has failing screens`).toEqual([]);
}
