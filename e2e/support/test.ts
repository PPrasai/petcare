import { test as base } from '@playwright/test';
import type { Browser, BrowserContext } from '@playwright/test';

// Every spec imports `test` and `expect` from here, so the fixtures below reach all of them. The rest of
// `@playwright/test` (types such as `Page`) is re-exported unchanged.
export * from '@playwright/test';

/**
 * With PETCARE_NEIGHBOURS_NOW=1 the app renders a pet profile's whole adjacent set of tabs in its first
 * render (SPEC-petcare-003 §5.12.3, "One forced run"): it reads `window.__petcareNeighboursNow` at the
 * profile's mount. An init script on every context sets it before any page script runs.
 */
const neighboursNow = !!process.env.PETCARE_NEIGHBOURS_NOW;
const forceNeighbours = (context: BrowserContext) =>
  context.addInitScript(() => {
    (window as unknown as { __petcareNeighboursNow: boolean }).__petcareNeighboursNow = true;
  });

export const test = base.extend<{ cpuThrottle: undefined }>({
  // A spec that makes its own context through `browser.newContext` gets the same init script.
  browser: [
    async ({ browser }, use) => {
      if (!neighboursNow) return use(browser);
      const original = browser.newContext.bind(browser);
      const wrapped: Browser['newContext'] = async (options) => {
        const context = await original(options);
        await forceNeighbours(context);
        return context;
      };
      browser.newContext = wrapped;
      try {
        await use(browser);
      } finally {
        browser.newContext = original;
      }
    },
    { scope: 'worker' },
  ],
  context: async ({ context }, use) => {
    if (neighboursNow) await forceNeighbours(context);
    await use(context);
  },
  /**
   * The CPU slowdown for stability runs (aeom recipe ui-checks-playwright.md#settled): with
   * AEOM_CPU_THROTTLE=4, Chromium runs four times slower, as CI's machines can. A race that waits on a
   * value that only looks stable fails here before it fails on CI (DEF-013). Unset, it does nothing.
   * WebKit and Firefox have no CPU throttle: there a stability run only repeats.
   */
  cpuThrottle: [
    async ({ page, browserName }, use) => {
      const rate = Number(process.env.AEOM_CPU_THROTTLE ?? 1);
      if (rate > 1 && browserName === 'chromium') {
        const cdp = await page.context().newCDPSession(page);
        await cdp.send('Emulation.setCPUThrottlingRate', { rate });
        console.log(`[aeom] cpu throttle ${rate}x`);
      }
      await use(undefined);
    },
    { auto: true },
  ],
});
