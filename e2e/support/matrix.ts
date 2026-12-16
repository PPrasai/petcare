import { mkdir, writeFile } from 'node:fs/promises';
import { answerInstall, expect, test } from './test';
import type { Browser, BrowserContext, Page } from './test';
import { signUp } from './app';
import { SCREENS } from './screens';
import type { Screen, Session } from './screens';
import { appBaseURL } from './base-url';
import { settleAnimations } from './motion';

/** The widths and themes every screen state is checked at (SPEC-petcare-003 §6.2). */
export const WIDTHS = [
  { w: 390, h: 844, touch: true },
  { w: 900, h: 720, touch: false },
  { w: 1280, h: 720, touch: false },
] as const;
/** The looks the a11y matrix and the review shots run in (SPEC-petcare-003 §5.11.1). */
export const A11Y_THEMES = ['light', 'dark', 'dawn', 'dusk'] as const;
/** The looks the layout specs run in: layout cannot depend on the look (T1-1). */
export const LAYOUT_THEMES = ['light', 'dark'] as const;

/** The device scheme a cell's look is shown on: dawn is a light look, dusk a dark one. */
export function cellScheme(theme: Theme): 'light' | 'dark' {
  return theme === 'dark' || theme === 'dusk' ? 'dark' : 'light';
}

/** The theme mode a cell pins: light and dark follow the device (`system`); dawn and dusk are chosen. */
export function cellMode(theme: Theme): 'system' | 'dawn' | 'dusk' {
  return theme === 'dawn' || theme === 'dusk' ? theme : 'system';
}

export interface Size {
  w: number;
  h: number;
  touch: boolean;
}
export type Width = (typeof WIDTHS)[number];
export type Theme = (typeof A11Y_THEMES)[number];
export interface Cell {
  width: Size;
  theme: Theme;
  /** For example `390/dark`. */
  label: string;
}

/**
 * Declares one test per width and theme. A failure names its cell. A cell pins its theme mode
 * (`cellMode`) on the device scheme of its look (`cellScheme`), so the clock never picks the look.
 */
export function forEachCell(
  title: string,
  fn: (cell: Cell, browser: Browser) => Promise<void>,
  themes: readonly Theme[] = A11Y_THEMES,
) {
  for (const width of WIDTHS) {
    for (const theme of themes) {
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
    colorScheme: cellScheme(cell.theme),
    reducedMotion: 'reduce',
    baseURL: appBaseURL(),
    ...(options.fixedTime ? { timezoneId: 'UTC', locale: 'en-US' } : {}),
  });
  if (options.fixedTime) await context.clock.setFixedTime(new Date(options.fixedTime));
  await context.addInitScript((mode) => {
    try {
      localStorage.setItem('petcare-theme', mode);
    } catch {
      // No storage: the mode of the account decides.
    }
  }, cellMode(cell.theme));
  await answerInstall(context);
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
  await page.emulateMedia({ colorScheme: cellScheme(cell.theme), reducedMotion: 'reduce' });
  return { context, page, net };
}

/**
 * Sets the signed-in account's theme mode and proves the page shows `look` (SPEC-petcare-003 §5.11.1).
 * Right after sign-up the app adopts the device time zone and saves the whole preferences object; a PUT
 * made before that settles can be overwritten, so the helper waits for the adoption first.
 */
export async function setAccountTheme(page: Page, mode: string, look: string) {
  // 1. The time-zone adoption has settled (at once on a UTC host).
  const zone = await page.evaluate(() => Intl.DateTimeFormat().resolvedOptions().timeZone);
  // Each read reports what it got, so a failure names the status, error or delay it saw (DEF-057).
  await expect
    .poll(async () => {
      const started = Date.now();
      try {
        const response = await page.request.get('/api/me', { timeout: 4_000 });
        if (!response.ok()) return `HTTP ${response.status()} after ${Date.now() - started} ms`;
        return (await response.json()).preferences.timeZone;
      } catch (error) {
        return `${String(error).split('\n')[0]} after ${Date.now() - started} ms`;
      }
    })
    .toBe(zone);
  // 2. The device holds no waiting copy that a later start would send again.
  await page.goto('/settings');
  await expect(page.getByRole('navigation', { name: 'Main' })).toBeVisible();
  await expect(page.getByText('Saved on this device. Will sync when online.')).toHaveCount(0);
  // 3. Save the mode on the account.
  const me = await (await page.request.get('/api/me')).json();
  const put = await page.request.put('/api/me/preferences', {
    headers: { origin: appBaseURL() },
    data: { ...me.preferences, theme: mode },
  });
  expect([put.status(), await put.text()]).toEqual([200, expect.anything()]);
  // 4. Start applies the account's theme.
  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('data-theme', look);
}

export async function startSession(page: Page, session: Session, theme: Theme = 'light') {
  if (session === 'demo') {
    await page.goto('/sign-in');
    await page.getByRole('button', { name: 'Try the demo' }).click();
    await expect(page.getByRole('navigation', { name: 'Main' })).toBeVisible();
  } else if (session === 'account') {
    await signUp(page, 'matrix');
    await setAccountTheme(page, cellMode(theme), theme);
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
  // One call, after the state's ready and open steps and before any check, so axe and the layout
  // rules never read a fade half-way (an opacity under 1 lowers the contrast axe computes).
  await settleAnimations(page);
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
      await startSession(page, session, cell.theme);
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
