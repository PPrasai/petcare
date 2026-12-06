import { test as base } from '@playwright/test';

// Every spec imports `test` and `expect` from here, so the fixtures below reach all of them. The rest of
// `@playwright/test` (types such as `Page`) is re-exported unchanged.
export * from '@playwright/test';

/**
 * The CPU slowdown for stability runs (aeom recipe ui-checks-playwright.md#settled): with
 * AEOM_CPU_THROTTLE=4, Chromium runs four times slower, as CI's machines can. A race that waits on a
 * value that only looks stable fails here before it fails on CI (DEF-013). Unset, it does nothing.
 * WebKit and Firefox have no CPU throttle: there a stability run only repeats.
 */
export const test = base.extend<{ cpuThrottle: undefined }>({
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
