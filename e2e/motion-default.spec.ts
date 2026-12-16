import { expect, test } from './support/test';
import type { Page } from './support/test';

// QA-76, SPEC-petcare-003 §5.12 "Test default" (M1-3, AC-188): `playwright.config.ts` `use` carries
// `reducedMotion: 'reduce'`, so every spec runs with fades and instant exits. Playwright copies its
// `use` options into every `browser.newContext()` that does not set them. A motion spec opts out with
// `test.use({ reducedMotion: 'no-preference' })`; this one must not.

const reduces = (page: Page) =>
  page.evaluate(() => ({
    reduce: matchMedia('(prefers-reduced-motion: reduce)').matches,
    noPreference: matchMedia('(prefers-reduced-motion: no-preference)').matches,
  }));

test('M1-3: the page fixture and a bare new context both match reduced motion', async ({
  page,
  browser,
}) => {
  await page.goto('about:blank');
  expect(await reduces(page)).toEqual({ reduce: true, noPreference: false });

  // A context with no options of its own, as the specs that build one do.
  const context = await browser.newContext();
  try {
    const bare = await context.newPage();
    await bare.goto('about:blank');
    expect(await reduces(bare)).toEqual({ reduce: true, noPreference: false });
  } finally {
    await context.close();
  }
});
