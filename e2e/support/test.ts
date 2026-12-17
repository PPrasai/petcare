import { test as base } from '@playwright/test';
import type { BrowserContext, Page } from '@playwright/test';

// Every spec imports `test` and `expect` from here, so the fixtures below reach all of them. The rest of
// `@playwright/test` (types such as `Page`) is re-exported unchanged.
export * from '@playwright/test';

/**
 * T-SEED (INC-petcare-003 5.2): starts every context with the install invitation answered ("Don't ask
 * again"), so no spec sees the banner on Home by the count of its loads. Written only when the key is
 * absent, the way `matrix.ts` seeds `petcare-theme`. Only `install-prompt.spec.ts` opts out
 * (`test.use({ installPrompt: 'live' })`); a context made with `browser.newContext` is not seeded, and a
 * spec that loads Home three times in one touch context calls this itself.
 */
export async function answerInstall(context: BrowserContext): Promise<void> {
  await context.addInitScript(() => {
    try {
      if (localStorage.getItem('petcare-install') === null) {
        localStorage.setItem(
          'petcare-install',
          JSON.stringify({ v: 1, opens: 0, notNow: null, never: true, installed: false }),
        );
      }
    } catch {
      // No storage (an opaque page): nothing to seed.
    }
  });
}

/**
 * Applies the stability run's CPU slowdown (below) to a page. The fixture does it for `page`; a spec that
 * opens its own pages with `browser.newContext` calls it for each, or its stability run is not slowed.
 */
export async function throttleCpu(page: Page): Promise<void> {
  const rate = Number(process.env.AEOM_CPU_THROTTLE ?? 1);
  if (rate > 1 && page.context().browser()?.browserType().name() === 'chromium') {
    const cdp = await page.context().newCDPSession(page);
    await cdp.send('Emulation.setCPUThrottlingRate', { rate });
    console.log(`[aeom] cpu throttle ${rate}x`);
  }
}

/**
 * The CPU slowdown for stability runs (aeom recipe ui-checks-playwright.md#settled): with
 * AEOM_CPU_THROTTLE=4, Chromium runs four times slower, as CI's machines can. A race that waits on a
 * value that only looks stable fails here before it fails on CI (DEF-013). Unset, it does nothing.
 * WebKit and Firefox have no CPU throttle: there a stability run only repeats.
 */
export const test = base.extend<{
  cpuThrottle: undefined;
  installSeed: undefined;
  /** 'seeded' (default): the install invitation starts answered (T-SEED). 'live': it starts as a new device. */
  installPrompt: 'seeded' | 'live';
}>({
  installPrompt: ['seeded', { option: true }],
  installSeed: [
    async ({ context, installPrompt }, use) => {
      if (installPrompt !== 'live') await answerInstall(context);
      await use(undefined);
    },
    { auto: true },
  ],
  cpuThrottle: [
    async ({ page }, use) => {
      await throttleCpu(page);
      await use(undefined);
    },
    { auto: true },
  ],
});
