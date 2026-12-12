import { expect, test } from './support/test';
import { signUp } from './support/app';
import { setAccountTheme } from './support/matrix';
import { appBaseURL } from './support/base-url';
import { workerControls } from './support/sw-update';
import type { Browser, BrowserContext, Page } from './support/test';

// SPEC-petcare-003 §5.11.2 T1-5 (AC-170, QA-70): the account's theme becomes the device's at sign-in and at start.
// One describe per slice; T2's blocks (pr3-06t) follow this one.
test.describe('T1 theme modes', () => {
  test.describe('T1-5: an account set to dusk shows dusk on a device that stored light, and keeps both the adopted zone and dusk in Kathmandu', () => {
    test('part 1: on a device that stored light', async ({ page, browser }) => {
      // An account set to dusk, signed in on a device that stored light.
      const email = await signUp(page, 'modes');
      await setAccountTheme(page, 'dusk', 'dusk');

      const device = await browser.newContext({ baseURL: appBaseURL() });
      try {
        await device.addInitScript(() => {
          try {
            localStorage.setItem('petcare-theme', 'light');
          } catch {
            // No storage: the account's theme decides.
          }
        });
        const other = await device.newPage();
        await other.goto('/sign-in');
        await other.getByLabel('Email').fill(email);
        await other.getByLabel('Password', { exact: true }).fill('correct-horse-battery');
        await other.getByRole('button', { name: 'Sign in' }).click();
        await expect(other.getByRole('navigation', { name: 'Main' })).toBeVisible();
        await expect(other.locator('html')).toHaveAttribute('data-theme', 'dusk');
      } finally {
        await device.close();
      }
    });

    test('part 2: Kathmandu keeps the adopted zone and dusk', async ({ browser }) => {
      // A device in Kathmandu and a fresh account, so the time-zone adoption runs first (§5.11.2:
      // an account already set to dusk is not an untouched default and would never adopt).
      const kathmandu = await browser.newContext({
        baseURL: appBaseURL(),
        timezoneId: 'Asia/Kathmandu',
      });
      try {
        const zoned = await kathmandu.newPage();
        await signUp(zoned, 'modes-ktm');
        // The account adopts the zone the device reports. Chromium's ICU names Kathmandu by its legacy
        // alias Asia/Katmandu, so compare with what this page reports, and check that is Kathmandu.
        const deviceZone = await zoned.evaluate(
          () => Intl.DateTimeFormat().resolvedOptions().timeZone,
        );
        expect(['Asia/Kathmandu', 'Asia/Katmandu']).toContain(deviceZone);
        await expect
          .poll(
            async () => (await (await zoned.request.get('/api/me')).json()).preferences.timeZone,
          )
          .toBe(deviceZone);
        await setAccountTheme(zoned, 'dusk', 'dusk');
        const me = await (await zoned.request.get('/api/me')).json();
        expect(me.preferences).toMatchObject({ timeZone: deviceZone, theme: 'dusk' });
        await expect(zoned.locator('html')).toHaveAttribute('data-theme', 'dusk');
      } finally {
        await kathmandu.close();
      }
    });
  });
});

// SPEC-petcare-003 §5.11.3 T2-3…T2-7 (AC-175…179, QA-72, QA-73): the mode runtime. Written ahead of the
// product code (pr3-05), so these fail until it lands. Every case stores its mode; each waits on the
// attribute, the class or the meta it expects, never on time (aeom recipe ui-checks-playwright.md#settled).
const DUSK_BG = 'rgb(21, 32, 57)';
const DUSK_META = '#152039';
const LIGHT_BG = 'rgb(242, 241, 239)';
const LIGHT_META = '#f2f1ef';

/** A context that stores `mode` as the device's theme mode before any page script runs. */
async function deviceWith(
  browser: Browser,
  mode: string,
  options: Parameters<Browser['newContext']>[0] = {},
): Promise<BrowserContext> {
  const context = await browser.newContext({ baseURL: appBaseURL(), ...options });
  await context.addInitScript((stored) => {
    try {
      localStorage.setItem('petcare-theme', stored);
    } catch {
      // No storage: the boot script falls back to time of day.
    }
  }, mode);
  return context;
}

async function expectMetas(page: Page, color: string): Promise<void> {
  const metas = page.locator('meta[name="theme-color"]');
  await expect(metas).toHaveCount(2);
  await expect(metas.nth(0)).toHaveAttribute('content', color);
  await expect(metas.nth(1)).toHaveAttribute('content', color);
}

/** Records every time `html` gains or loses `theme-fade`, from the first node of the document. */
async function recordFades(context: BrowserContext): Promise<void> {
  await context.addInitScript(() => {
    const w = window as unknown as { __fades: { added: number[]; removed: number[] } };
    w.__fades = { added: [], removed: [] };
    let had = false;
    new MutationObserver(() => {
      const has = document.documentElement.classList.contains('theme-fade');
      if (has && !had) w.__fades.added.push(performance.now());
      if (!has && had) w.__fades.removed.push(performance.now());
      had = has;
    }).observe(document, { subtree: true, attributes: true, attributeFilter: ['class'] });
  });
}

function fades(page: Page): Promise<{ added: number[]; removed: number[] }> {
  return page.evaluate(
    () => (window as unknown as { __fades: { added: number[]; removed: number[] } }).__fades,
  );
}

test.describe('T2', () => {
  test('T2-3: with the bundle delayed, the stored look, background and both metas are set before it runs', async ({
    browser,
  }) => {
    for (const { mode, scheme, look, bg, meta } of [
      { mode: 'dusk', scheme: 'light', look: 'dusk', bg: DUSK_BG, meta: DUSK_META },
      { mode: 'light', scheme: 'dark', look: 'light', bg: LIGHT_BG, meta: LIGHT_META },
    ] as const) {
      const context = await deviceWith(browser, mode, { colorScheme: scheme });
      try {
        const page = await context.newPage();
        // The main bundle is held until the checks are done; `held` proves the route caught it.
        let held = false;
        let release: () => void = () => undefined;
        const gate = new Promise<void>((resolve) => {
          release = resolve;
        });
        await page.route('**/assets/index-*.js', async (route) => {
          held = true;
          await gate;
          await route.continue();
        });
        await page.goto('/sign-in', { waitUntil: 'commit' });
        await expect(page.locator('html')).toHaveAttribute('data-theme', look);
        await expect(page.locator('body')).toHaveCSS('background-color', bg);
        await expectMetas(page, meta);
        // Still before the bundle ran: it was caught and not yet let through.
        expect(held).toBe(true);
        await expect(page.locator('#root')).toBeEmpty();
        release();
        await expect(page.locator('#root')).not.toBeEmpty();
        await expect(page.locator('html')).toHaveAttribute('data-theme', look);
      } finally {
        await context.close();
      }
    }
  });

  test('T2-4: offline under the service worker, the boot script sets dusk once while head is parsed, with both metas', async ({
    browser,
  }) => {
    const context = await deviceWith(browser, 'dusk');
    try {
      await context.addInitScript(() => {
        const w = window as unknown as {
          __sets: { value: string | null; bodyNull: boolean; metas: (string | null)[] }[];
        };
        w.__sets = [];
        new MutationObserver((records) => {
          for (const record of records) {
            const value = (record.target as Element).getAttribute('data-theme');
            w.__sets.push({
              value,
              bodyNull: document.body === null,
              metas: [...document.querySelectorAll('meta[name="theme-color"]')].map((m) =>
                m.getAttribute('content'),
              ),
            });
          }
        }).observe(document, { subtree: true, attributes: true, attributeFilter: ['data-theme'] });
      });
      const page = await context.newPage();
      await page.goto('/sign-in');
      await workerControls(page);
      await context.setOffline(true);
      await page.reload();
      await expect(page.locator('#root')).not.toBeEmpty();
      await expect(page.locator('html')).toHaveAttribute('data-theme', 'dusk');
      await expect(page.locator('body')).toHaveCSS('background-color', DUSK_BG);
      const sets = await page.evaluate(
        () =>
          (
            window as unknown as {
              __sets: { value: string | null; bodyNull: boolean; metas: (string | null)[] }[];
            }
          ).__sets,
      );
      expect(sets.map((set) => set.value)).toEqual(['dusk']);
      expect(sets[0]?.bodyNull).toBe(true);
      expect(sets[0]?.metas).toEqual([DUSK_META, DUSK_META]);
    } finally {
      await context.close();
    }
  });

  // Each pass is its own context, so each is its own test (no raised timeout). Every pass runs under
  // no-preference and records the fades: only a resolve that is not the first one fades, so exactly
  // one fade after the crossing or the wake proves the timer or the listener did the work, not the
  // runtime's first resolve reading a clock that had already moved.
  test.describe('T2-5: Time of day crosses 17:00 to dusk without a reload, and each wake event moves dusk to dark after 20:00', () => {
    test('the clock crossing 17:00 with the page open', async ({ browser }) => {
      const crossing = await deviceWith(browser, 'time', {
        timezoneId: 'UTC',
        reducedMotion: 'no-preference',
      });
      try {
        await recordFades(crossing);
        const page = await crossing.newPage();
        await page.clock.install({ time: new Date('2026-12-08T16:59:30Z') });
        await page.goto('/sign-in');
        await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
        // DEF-056: the boot script sets light before the app mounts; the sign-in form proves the app,
        // and with it the theme runtime and its 17:00 timer, is up before the clock moves.
        await expect(page.getByRole('button', { name: 'Sign in' })).toBeVisible();
        expect((await fades(page)).added).toEqual([]);
        await page.evaluate(() => {
          (window as unknown as { __kept: boolean }).__kept = true;
        });
        await page.clock.fastForward('01:00');
        await expect(page.locator('html')).toHaveAttribute('data-theme', 'dusk');
        await expectMetas(page, DUSK_META);
        // The timer's resolve is a later one, so it fades once; the first resolve could not have.
        await expect.poll(async () => (await fades(page)).added.length).toBe(1);
        await expect.poll(async () => (await fades(page)).removed.length).toBe(1);
        expect((await fades(page)).added).toHaveLength(1);
        // No reload: the marker set before the crossing is still there.
        expect(await page.evaluate(() => (window as unknown as { __kept?: boolean }).__kept)).toBe(
          true,
        );
      } finally {
        await crossing.close();
      }
    });

    const wakes: Record<'visibilitychange' | 'pageshow' | 'focus', () => void> = {
      visibilitychange: () => {
        Object.defineProperty(document, 'visibilityState', {
          configurable: true,
          get: () => 'visible',
        });
        document.dispatchEvent(new Event('visibilitychange'));
      },
      pageshow: () => {
        window.dispatchEvent(new Event('pageshow'));
      },
      focus: () => {
        window.dispatchEvent(new Event('focus'));
      },
    };
    for (const [name, wake] of Object.entries(wakes)) {
      test(`${name} after 20:00`, async ({ browser }) => {
        const context = await deviceWith(browser, 'time', {
          timezoneId: 'UTC',
          reducedMotion: 'no-preference',
        });
        try {
          await recordFades(context);
          const page = await context.newPage();
          await page.clock.install({ time: new Date('2026-12-08T19:59:00Z') });
          await page.goto('/sign-in');
          await expect(page.locator('html')).toHaveAttribute('data-theme', 'dusk');
          // DEF-056: a wake event before the app mounts would reach no listener.
          await expect(page.getByRole('button', { name: 'Sign in' })).toBeVisible();
          // Setting the clock fires no timer: the look stays dusk, with no fade, until a wake event.
          await page.clock.setSystemTime(new Date('2026-12-08T20:00:30Z'));
          await expect(page.locator('html')).toHaveAttribute('data-theme', 'dusk');
          expect((await fades(page)).added).toEqual([]);
          await page.evaluate(wake);
          await expect(page.locator('html'), `after ${name}`).toHaveAttribute('data-theme', 'dark');
          await expectMetas(page, '#14161c');
          // The wake's resolve is a later one, so it fades once.
          await expect.poll(async () => (await fades(page)).added.length).toBe(1);
          await expect.poll(async () => (await fades(page)).removed.length).toBe(1);
          expect((await fades(page)).added).toHaveLength(1);
        } finally {
          await context.close();
        }
      });
    }
  });

  test('T2-6: Match my device follows a live light and dark switch without a reload', async ({
    browser,
  }) => {
    const context = await deviceWith(browser, 'system', { colorScheme: 'light' });
    try {
      const page = await context.newPage();
      await page.goto('/sign-in');
      await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
      await page.evaluate(() => {
        (window as unknown as { __kept: boolean }).__kept = true;
      });
      await page.emulateMedia({ colorScheme: 'dark' });
      await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
      await page.emulateMedia({ colorScheme: 'light' });
      await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
      expect(await page.evaluate(() => (window as unknown as { __kept?: boolean }).__kept)).toBe(
        true,
      );
    } finally {
      await context.close();
    }
  });

  test.describe('T2-7: a crossing fades only under no-preference, and is instant under reduce and at load', () => {
    for (const motion of ['reduce', 'no-preference'] as const) {
      test(`under ${motion}`, async ({ browser }) => {
        const context = await deviceWith(browser, 'time', {
          timezoneId: 'UTC',
          reducedMotion: motion,
        });
        try {
          await recordFades(context);
          const page = await context.newPage();
          await page.clock.install({ time: new Date('2026-12-08T16:59:30Z') });
          await page.goto('/sign-in');
          await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
          await expect(page.locator('#root')).not.toBeEmpty();
          // No fade at load.
          expect((await fades(page)).added).toEqual([]);

          await page.clock.fastForward('01:00');
          await expect(page.locator('html')).toHaveAttribute('data-theme', 'dusk');
          if (motion === 'reduce') {
            await expect(page.locator('html')).not.toHaveClass(/theme-fade/);
            await expect(page.locator('body')).toHaveCSS('transition-duration', '0s');
            expect((await fades(page)).added).toEqual([]);
          } else {
            await expect.poll(async () => (await fades(page)).added.length).toBe(1);
            await expect(page.locator('html')).not.toHaveClass(/theme-fade/);
            await expect.poll(async () => (await fades(page)).removed.length).toBe(1);
            const seen = await fades(page);
            expect((seen.removed[0] ?? Infinity) - (seen.added[0] ?? 0)).toBeLessThanOrEqual(600);
          }
        } finally {
          await context.close();
        }
      });
    }
  });
});
