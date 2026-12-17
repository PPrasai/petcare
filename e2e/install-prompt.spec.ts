import AxeBuilder from '@axe-core/playwright';
import { devices, expect, test, throttleCpu } from './support/test';
import type { Browser, BrowserContext, Page } from './support/test';
import { appBaseURL } from './support/base-url';
import { cellMode, cellScheme } from './support/matrix';
import { settleAnimations } from './support/motion';

// CAP-17, INC-petcare-003 AC-266..AC-270: the install invitation on Home, the Settings row and the how-to
// card. This spec starts every device as new: T-SEED (support/test.ts) must not answer the invitation here.
// Its contexts come from `browser.newContext`, never from matrix.ts `open()` (which seeds).
test.use({ installPrompt: 'live' });

// ---- Devices (INC-petcare-003 §3 "Devices"): spread without defaultBrowserType, which a spec may not set.
function without<T extends { defaultBrowserType?: unknown }>(device: T) {
  const { defaultBrowserType: _ignored, ...rest } = device;
  void _ignored;
  return rest;
}
const PIXEL = {
  ...without(devices['Pixel 7']),
  viewport: { width: 390, height: 844 },
};
const IPHONE = without(devices['iPhone 13']);
const DESKTOP = {
  ...without(devices['Desktop Chrome']),
  viewport: { width: 1280, height: 720 },
};
const IPADOS_UA =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Safari/605.1.15';
const IPAD = {
  userAgent: IPADOS_UA,
  hasTouch: true,
  viewport: { width: 820, height: 1180 },
};
/** The tablet cell of AC-270 (touch, coarse pointer). */
const TABLET = { ...PIXEL, viewport: { width: 820, height: 1180 } };

// ---- The clock: absolute days from day 1 = 2027-01-04T09:00 UTC (a Monday) ----
const DAY_1 = Date.UTC(2027, 0, 4, 9, 0, 0);
const dayAt = (day: number) => new Date(DAY_1 + (day - 1) * 86_400_000);
/** Moves the page clock to an absolute day; the next load sees it. */
async function moveToDay(page: Page, day: number) {
  await page.clock.setSystemTime(dayAt(day));
}

type Options = Parameters<Browser['newContext']>[0];

/** A new context in UTC with the page clock installed at day 1 before the first load. */
async function newDevice(
  browser: Browser,
  options: Options,
  extra: { mode?: 'system' | 'dawn' | 'dusk'; scheme?: 'light' | 'dark' } = {},
): Promise<{ context: BrowserContext; page: Page }> {
  const context = await browser.newContext({
    ...options,
    timezoneId: 'UTC',
    locale: 'en-US',
    baseURL: appBaseURL(),
    ...(extra.scheme ? { colorScheme: extra.scheme } : {}),
  });
  if (extra.mode) {
    await context.addInitScript((mode) => {
      try {
        localStorage.setItem('petcare-theme', mode);
      } catch {
        // No storage: the mode of the account decides.
      }
    }, extra.mode);
  }
  const page = await context.newPage();
  await throttleCpu(page); // stability runs slow these pages too (the fixture only slows `page`)
  await page.clock.install({ time: dayAt(1) });
  return { context, page };
}

// ---- R-OPEN: proof of each load (recipe ui-checks-playwright.md#settled) ----
/**
 * After a load: the opened screen's heading is visible, and `petcare-install`.opens reads `n`. Every recorded
 * opening changes the stored value and the banner's state is decided in the same synchronous call (Q-I), so
 * only after this is an assertion, an absence included, a proof. No sleep, retry or longer timeout.
 */
async function openingRecorded(page: Page, n: number) {
  await expect(page.getByRole('heading', { level: 1 }).first()).toBeVisible();
  await expect
    .poll(() =>
      page.evaluate(() => {
        try {
          const raw = localStorage.getItem('petcare-install');
          return raw === null ? null : ((JSON.parse(raw) as { opens?: number }).opens ?? null);
        } catch {
          return null;
        }
      }),
    )
    .toBe(n);
}

/** The opening 1: "Try the demo" from /sign-in. */
async function startDemo(page: Page) {
  await page.goto('/sign-in');
  await page.getByRole('button', { name: 'Try the demo' }).click();
  await openingRecorded(page, 1);
}
async function reload(page: Page, n: number) {
  await page.reload();
  await openingRecorded(page, n);
}
/** Demo started and reloaded twice: the 3rd opening. */
async function toThirdOpening(page: Page) {
  await startDemo(page);
  await reload(page, 2);
  await reload(page, 3);
}

// ---- Selectors (chosen from §2.2 copy and §5.1; every one is listed in the hand-back) ----
const banner = (page: Page) => page.getByRole('region', { name: 'Install PetCare', exact: true });
const bannerButton = (page: Page, name: 'Install' | 'Not now' | "Don't ask again") =>
  banner(page).getByRole('button', { name, exact: true });
const homeGreeting = (page: Page) =>
  page.getByRole('heading', { level: 1, name: /^Good (morning|afternoon|evening)/ });
/** Settings' own "Install" button (the row "Install the app"). Settings has no other button of that name. */
const settingsInstall = (page: Page) => page.getByRole('button', { name: 'Install', exact: true });
const card = (page: Page, title: string) => page.getByRole('dialog', { name: title, exact: true });

async function goHome(page: Page) {
  await page.getByRole('link', { name: 'Home', exact: true }).first().click();
  await expect(homeGreeting(page)).toBeVisible();
}
async function openSettings(page: Page) {
  // The sidebar link is named "Settings"; on a phone the More page's row adds its subtitle
  // ("Settings Reminders, sign-in, your data"), so the name only has to start with Settings.
  const settings = page.getByRole('link', { name: /^Settings\b/ }).first();
  if (!(await settings.isVisible())) {
    await page
      .getByRole('navigation', { name: 'Main' })
      .getByRole('link', { name: 'More', exact: true })
      .click();
  }
  await settings.click();
  await expect(page.getByRole('heading', { level: 1, name: 'Settings' })).toBeVisible();
}
/** Opens /sign-in and reports whether the device has a coarse primary pointer (a browser that stops emulating it fails loud). */
async function coarseAtSignIn(page: Page) {
  await page.goto('/sign-in');
  return isCoarse(page);
}
const isCoarse = (page: Page) => page.evaluate(() => matchMedia('(pointer: coarse)').matches);

// ---- The synthetic browser offer (beforeinstallprompt) ----
/**
 * Dispatches a cancelable `beforeinstallprompt` whose `prompt()` counts its calls and whose `userChoice`
 * resolves to `outcome`. Returns what `dispatchEvent` returned: false when the app called preventDefault
 * (it holds the event), true when it left the browser's own offer alone.
 */
async function offerInstall(page: Page, outcome: 'accepted' | 'dismissed'): Promise<boolean> {
  return page.evaluate((chosen) => {
    const w = window as unknown as { __installPromptCalls: number };
    w.__installPromptCalls = 0;
    const event = new Event('beforeinstallprompt', { cancelable: true });
    Object.assign(event, {
      platforms: ['web'],
      prompt: async () => {
        w.__installPromptCalls += 1;
      },
      userChoice: Promise.resolve({ outcome: chosen, platform: 'web' }),
    });
    return window.dispatchEvent(event);
  }, outcome);
}
const promptCalls = (page: Page) =>
  page.evaluate(
    () => (window as unknown as { __installPromptCalls?: number }).__installPromptCalls ?? 0,
  );
const fireInstalled = (page: Page) =>
  page.evaluate(() => window.dispatchEvent(new Event('appinstalled')));

const sideways = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);

test("on a phone the invitation shows at the 3rd opening, even on the same day, Not now holds it 14 days, and Don't ask again ends it", async ({
  browser,
}) => {
  const { context, page } = await newDevice(browser, PIXEL);
  try {
    expect(await coarseAtSignIn(page)).toBe(true);

    // Opening 1: the demo.
    await page.getByRole('button', { name: 'Try the demo' }).click();
    await openingRecorded(page, 1);
    await expect(banner(page)).toHaveCount(0);

    // Opening 2.
    await reload(page, 2);
    await expect(banner(page)).toHaveCount(0);

    // In-app navigation adds nothing: Emergency, Settings, back to Home.
    await page.getByRole('link', { name: 'Emergency', exact: true }).click();
    await expect(homeGreeting(page)).toHaveCount(0);
    await openSettings(page);
    await goHome(page);
    await openingRecorded(page, 2);
    await expect(banner(page)).toHaveCount(0);

    // Opening 3, still day 1.
    await reload(page, 3);
    const region = banner(page);
    await expect(region).toBeVisible();
    await expect(
      page.getByRole('main').getByRole('region', { name: 'Install PetCare' }),
    ).toBeVisible();
    await expect(region).toContainText(
      'Add it to your home screen. It opens like an app and works offline.',
    );
    await expect(bannerButton(page, 'Install')).toBeVisible();
    await expect(bannerButton(page, 'Not now')).toBeVisible();
    await expect(bannerButton(page, "Don't ask again")).toBeVisible();
    // It did not take focus.
    await expect(region.locator(':focus')).toHaveCount(0);

    // Not on Emergency.
    await page.getByRole('link', { name: 'Emergency', exact: true }).click();
    await expect(homeGreeting(page)).toHaveCount(0);
    await expect(banner(page)).toHaveCount(0);
    await goHome(page);
    await expect(banner(page)).toBeVisible();

    // Not now: gone, focus on Home's h1.
    await bannerButton(page, 'Not now').click();
    await expect(banner(page)).toHaveCount(0);
    await expect(page.getByRole('heading', { level: 1 }).first()).toBeFocused();

    // Day 1 again (opening 4): still gone.
    await reload(page, 4);
    await expect(banner(page)).toHaveCount(0);
    // Day 14, 13 days after (opening 5): still gone.
    await moveToDay(page, 14);
    await reload(page, 5);
    await expect(banner(page)).toHaveCount(0);
    // Day 15, 14 days after (opening 6): shows again.
    await moveToDay(page, 15);
    await reload(page, 6);
    await expect(banner(page)).toBeVisible();

    // Don't ask again: gone, focus on Home's h1.
    await bannerButton(page, "Don't ask again").click();
    await expect(banner(page)).toHaveCount(0);
    await expect(page.getByRole('heading', { level: 1 }).first()).toBeFocused();

    // Day 55 (opening 7): never again.
    await moveToDay(page, 55);
    await reload(page, 7);
    await expect(banner(page)).toHaveCount(0);

    // Settings keeps its row, whatever was answered.
    await openSettings(page);
    await expect(page.getByText('Install the app', { exact: true })).toBeVisible();
    await expect(settingsInstall(page)).toBeVisible();
  } finally {
    await context.close();
  }
});

test('where the browser offers it, Install installs in one tap, and a dismissed browser dialog counts as Not now', async ({
  browser,
}) => {
  // Part 1: dismissed.
  const first = await newDevice(browser, PIXEL);
  try {
    await toThirdOpening(first.page);
    await expect(banner(first.page)).toBeVisible();
    // The app holds the event: it called preventDefault, so dispatchEvent returned false.
    expect(await offerInstall(first.page, 'dismissed')).toBe(false);

    await bannerButton(first.page, 'Install').click();
    await expect.poll(() => promptCalls(first.page)).toBe(1);
    await expect(banner(first.page)).toHaveCount(0);
    await expect(card(first.page, 'Install PetCare')).toHaveCount(0);

    // The event is used: Settings opens the how-to card and calls no prompt().
    await openSettings(first.page);
    await settingsInstall(first.page).click();
    await expect(card(first.page, 'Install PetCare')).toBeVisible();
    expect(await promptCalls(first.page)).toBe(1);
    await card(first.page, 'Install PetCare')
      .getByRole('button', { name: 'Done', exact: true })
      .click();
    await expect(card(first.page, 'Install PetCare')).toHaveCount(0);

    // 13 days later (day 14), Not now's wait is not over: no invitation.
    await goHome(first.page);
    await moveToDay(first.page, 14);
    await reload(first.page, 4);
    await expect(banner(first.page)).toHaveCount(0);
  } finally {
    await first.context.close();
  }

  // Part 2: accepted, in a new context at its 3rd opening.
  const second = await newDevice(browser, PIXEL);
  try {
    await toThirdOpening(second.page);
    await expect(banner(second.page)).toBeVisible();
    expect(await offerInstall(second.page, 'accepted')).toBe(false);

    await bannerButton(second.page, 'Install').click();
    await expect.poll(() => promptCalls(second.page)).toBe(1);
    await fireInstalled(second.page);
    await expect(banner(second.page)).toHaveCount(0);

    await openSettings(second.page);
    await expect(second.page.getByText('Install the app', { exact: true })).toHaveCount(0);
    await expect(settingsInstall(second.page)).toHaveCount(0);

    // After a reload neither shows.
    await reload(second.page, 4);
    await expect(banner(second.page)).toHaveCount(0);
    await openSettings(second.page);
    await expect(second.page.getByText('Install the app', { exact: true })).toHaveCount(0);
  } finally {
    await second.context.close();
  }
});

test('without a browser install button, Install opens a how-to card with three steps, for iPhone, iPad and other browsers', async ({
  browser,
}) => {
  const apple = {
    title: 'Add PetCare to your Home Screen',
    steps: [
      "Tap the Share button. If you don't see it, tap ⋯ first.",
      'Scroll down and tap Add to Home Screen.',
      'Tap Add. PetCare is now on your Home Screen.',
    ],
  };
  const other = {
    title: 'Install PetCare',
    steps: [
      "Open your browser's menu.",
      'Tap Install app or Add to Home screen.',
      'Confirm. PetCare opens from your home screen.',
    ],
  };
  const expectCard = async (page: Page, shape: typeof apple) => {
    const dialog = card(page, shape.title);
    await expect(dialog).toBeVisible();
    const list = dialog.locator('ol');
    await expect(list).toHaveCount(1);
    const items = list.locator('li');
    await expect(items).toHaveCount(3);
    for (const [i, text] of shape.steps.entries()) {
      await expect(items.nth(i)).toContainText(text);
      // Each step has its picture, hidden from assistive technology.
      await expect(items.nth(i).locator('[aria-hidden="true"]').first()).toBeAttached();
      // Q-F "small picture": a step is one row (its number, picture and text side by side) and the
      // picture stays small (it once stretched to the card's width on a phone, eval D-4).
      const number = await items.nth(i).locator('i').boundingBox();
      const pic = await items.nth(i).locator('.pic').boundingBox();
      expect(pic?.width ?? Infinity, `step ${i + 1} picture width`).toBeLessThanOrEqual(80);
      expect(
        Math.abs(
          (number?.y ?? 0) + (number?.height ?? 0) / 2 - ((pic?.y ?? 0) + (pic?.height ?? 0) / 2),
        ),
        `step ${i + 1} number and picture on one row`,
      ).toBeLessThanOrEqual(4);
    }
  };
  /** Opens the card from `trigger`, checks it, then closes it with Escape and again with Done; focus returns each time. */
  const cardFrom = async (
    page: Page,
    trigger: () => ReturnType<Page['locator']>,
    shape: typeof apple,
  ) => {
    await trigger().click();
    await expectCard(page, shape);
    await page.keyboard.press('Escape');
    await expect(card(page, shape.title)).toHaveCount(0);
    await expect(trigger()).toBeFocused();
    await trigger().click();
    await expectCard(page, shape);
    await card(page, shape.title).getByRole('button', { name: 'Done', exact: true }).click();
    await expect(card(page, shape.title)).toHaveCount(0);
    await expect(trigger()).toBeFocused();
  };

  // iPhone.
  const phone = await newDevice(browser, IPHONE);
  try {
    expect(await coarseAtSignIn(phone.page)).toBe(true);
    await phone.page.getByRole('button', { name: 'Try the demo' }).click();
    await openingRecorded(phone.page, 1);
    await openSettings(phone.page);
    await cardFrom(phone.page, () => settingsInstall(phone.page), apple);

    // Its 3rd opening: the invitation's Install opens the card, and "Done" leaves the invitation shown.
    await goHome(phone.page);
    await reload(phone.page, 2);
    await reload(phone.page, 3);
    await expect(banner(phone.page)).toBeVisible();
    await bannerButton(phone.page, 'Install').click();
    await expectCard(phone.page, apple);
    await card(phone.page, apple.title).getByRole('button', { name: 'Done', exact: true }).click();
    await expect(card(phone.page, apple.title)).toHaveCount(0);
    await expect(banner(phone.page)).toBeVisible();
    await expect(bannerButton(phone.page, 'Install')).toBeFocused();

    // Installed on iPhone (navigator.standalone): no invitation and no row.
    await phone.context.addInitScript(() => {
      Object.defineProperty(navigator, 'standalone', { get: () => true });
    });
    await reload(phone.page, 4);
    await expect(banner(phone.page)).toHaveCount(0);
    await openSettings(phone.page);
    await expect(phone.page.getByText('Install the app', { exact: true })).toHaveCount(0);
    await expect(settingsInstall(phone.page)).toHaveCount(0);
  } finally {
    await phone.context.close();
  }

  // iPad with the desktop user agent (Macintosh, touch, 5 touch points).
  const pad = await newDevice(browser, IPAD);
  try {
    await pad.context.addInitScript(() => {
      Object.defineProperty(navigator, 'maxTouchPoints', { get: () => 5 });
    });
    await startDemo(pad.page);
    await openSettings(pad.page);
    await cardFrom(pad.page, () => settingsInstall(pad.page), apple);
  } finally {
    await pad.context.close();
  }

  // Pixel 7, no beforeinstallprompt event: the other browsers' card.
  const pixel = await newDevice(browser, PIXEL);
  try {
    await startDemo(pixel.page);
    await openSettings(pixel.page);
    await cardFrom(pixel.page, () => settingsInstall(pixel.page), other);
  } finally {
    await pixel.context.close();
  }
});

test('a desktop never sees the invitation or the Settings row, even when the browser offers an install', async ({
  browser,
}) => {
  const { context, page } = await newDevice(browser, DESKTOP);
  try {
    await page.goto('/sign-in');
    expect(await isCoarse(page)).toBe(false);
    await page.getByRole('button', { name: 'Try the demo' }).click();

    for (const n of [1, 2, 3, 4]) {
      if (n === 1) await openingRecorded(page, 1);
      else await reload(page, n);
      // The app did not call preventDefault: the browser's own offer is left alone.
      expect(await offerInstall(page, 'accepted')).toBe(true);
      await expect(banner(page)).toHaveCount(0);
      expect(await promptCalls(page)).toBe(0);
    }

    await openSettings(page);
    await expect(page.getByText('Install the app', { exact: true })).toHaveCount(0);
    await expect(settingsInstall(page)).toHaveCount(0);
    expect(await promptCalls(page)).toBe(0);
  } finally {
    await context.close();
  }
});

// AC-270's title names this group; each cell and scheme is its own test, so each has its own time
// budget (8 page loads and 8 axe scans did not fit one 30 s budget on a 4x slowed CPU).
test.describe('the invitation and the how-to card have no serious axe finding and no sideways scroll, in light and dark', () => {
  const axe = async (page: Page, where: string) => {
    await settleAnimations(page);
    const results = await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
      .analyze();
    const blocking = results.violations
      .filter((v) => v.impact === 'serious' || v.impact === 'critical')
      .map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(' | ')}`);
    expect(blocking, `${where} has serious or critical violations`).toEqual([]);
  };
  const tall = async (page: Page, button: ReturnType<Page['locator']>, what: string) => {
    const box = await button.boundingBox();
    expect(box?.height ?? 0, `${what} is at least 44 px tall`).toBeGreaterThanOrEqual(44);
  };

  const cells = [
    { name: 'phone', options: PIXEL, apple: { userAgent: devices['iPhone 13'].userAgent } },
    { name: 'tablet', options: TABLET, apple: { userAgent: IPADOS_UA } },
  ] as const;

  for (const cell of cells) {
    for (const theme of ['light', 'dark'] as const) {
      test(`${cell.name}, ${theme}`, async ({ browser }) => {
        const where = `${cell.name}/${theme}`;
        const extra = { mode: cellMode(theme), scheme: cellScheme(theme) };

        // The invitation, then the other browsers' card from its Install button (no event here).
        const device = await newDevice(browser, cell.options, extra);
        try {
          const page = device.page;
          expect(await coarseAtSignIn(page), `${where} is a coarse pointer`).toBe(true);
          await page.getByRole('button', { name: 'Try the demo' }).click();
          await openingRecorded(page, 1);
          await reload(page, 2);
          await reload(page, 3);

          const region = banner(page);
          await expect(region).toBeVisible();
          await axe(page, `${where} invitation`);
          expect(await sideways(page), `${where} invitation scrolls sideways`).toBeLessThanOrEqual(
            0,
          );

          // Its three buttons, reached by Tab in reading order.
          const reached: string[] = [];
          for (let i = 0; i < 60 && reached.length < 3; i++) {
            await page.keyboard.press('Tab');
            const name = await region.evaluate((r) => {
              const a = document.activeElement;
              return a && r.contains(a) ? (a.textContent ?? '').trim() : null;
            });
            if (name !== null) reached.push(name);
          }
          expect(reached, `${where} Tab order`).toEqual(['Install', 'Not now', "Don't ask again"]);
          for (const name of ['Install', 'Not now', "Don't ask again"] as const) {
            await tall(page, bannerButton(page, name), `${where} "${name}"`);
          }

          await bannerButton(page, 'Install').click();
          const dialog = card(page, 'Install PetCare');
          await expect(dialog).toBeVisible();
          await expect(dialog.locator('ol')).toHaveCount(1);
          await expect(dialog.locator('ol li [aria-hidden="true"]').first()).toBeAttached();
          await axe(page, `${where} other card`);
          await tall(
            page,
            dialog.getByRole('button', { name: 'Done', exact: true }),
            `${where} Done`,
          );
          expect(await sideways(page), `${where} other card scrolls sideways`).toBeLessThanOrEqual(
            0,
          );
        } finally {
          await device.context.close();
        }

        // The Apple card, from Settings, on the Apple user agent of the cell.
        const ios = await newDevice(browser, { ...cell.options, ...cell.apple }, extra);
        try {
          const page = ios.page;
          if (cell.name === 'tablet') {
            await ios.context.addInitScript(() => {
              Object.defineProperty(navigator, 'maxTouchPoints', { get: () => 5 });
            });
          }
          await startDemo(page);
          await openSettings(page);
          await settingsInstall(page).click();
          const dialog = card(page, 'Add PetCare to your Home Screen');
          await expect(dialog).toBeVisible();
          await expect(dialog.locator('ol')).toHaveCount(1);
          await expect(dialog.locator('ol li [aria-hidden="true"]').first()).toBeAttached();
          await axe(page, `${where} Apple card`);
          await tall(
            page,
            dialog.getByRole('button', { name: 'Done', exact: true }),
            `${where} Apple Done`,
          );
          expect(await sideways(page), `${where} Apple card scrolls sideways`).toBeLessThanOrEqual(
            0,
          );
        } finally {
          await ios.context.close();
        }
      });
    }
  }
});
