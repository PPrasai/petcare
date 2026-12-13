import type { Locator, Page } from './test';

/**
 * Waits for every running animation with a finite end to finish, or for `capMs`, whichever comes
 * first (SPEC-petcare-003 §5.12 "Settled before checks"). An infinite animation (the `.spin` of a
 * spinner) has no end and is skipped, so it never hits the cap; a paused one (held by
 * `holdAnimations`) is skipped too. Animations that start while others finish are waited for as well.
 * The cap is a ceiling for a stuck animation, not a delay: a settled page returns at once.
 */
export async function settleAnimations(page: Page, capMs = 2000): Promise<void> {
  // The page's own cap uses `setTimeout` and `performance.now`, which `page.clock.install()` replaces and
  // holds: under a paused clock it would never fire. The runner's real timer is the second ceiling (F-35).
  let ceiling: NodeJS.Timeout | undefined;
  const capped = new Promise<void>((resolve) => {
    ceiling = setTimeout(resolve, capMs + 250);
  });
  const settled = page.evaluate(async (cap) => {
    const deadline = performance.now() + cap;
    const pending = () =>
      document
        .getAnimations()
        .filter(
          (a) =>
            a.playState === 'running' && Number.isFinite(a.effect?.getComputedTiming().endTime),
        );
    for (let left = pending(); left.length > 0 && performance.now() < deadline; left = pending()) {
      let timer = 0;
      const cut = new Promise<void>((resolve) => {
        timer = window.setTimeout(resolve, Math.max(0, deadline - performance.now()));
      });
      // `finished` rejects when an animation is cancelled: that is also settled.
      await Promise.race([Promise.allSettled(left.map((a) => a.finished)), cut]);
      window.clearTimeout(timer);
    }
  }, capMs);
  try {
    await Promise.race([settled, capped]);
  } finally {
    clearTimeout(ceiling);
    // A page that was left hanging by the race must not fail the test later, on a closed page.
    settled.catch(() => undefined);
  }
}

/**
 * Runs the page's animations at `rate` of their speed (CDP `Animation.setPlaybackRate`, Chromium
 * only), so a spec can read a state "during the exit" without a wall-clock race. Use it only where
 * nothing is clicked during the exit (WAVES §1.4; otherwise `holdAnimations`). Returns a function
 * that puts the rate back to 1.
 */
export async function slowAnimations(page: Page, rate = 0.1): Promise<() => Promise<void>> {
  const browser = page.context().browser();
  if (browser?.browserType().name() !== 'chromium') {
    throw new Error('slowAnimations needs Chromium (CDP Animation.setPlaybackRate)');
  }
  const session = await page.context().newCDPSession(page);
  await session.send('Animation.enable');
  await session.send('Animation.setPlaybackRate', { playbackRate: rate });
  return async () => {
    await session.send('Animation.setPlaybackRate', { playbackRate: 1 });
    await session.detach().catch(() => undefined);
  };
}

/**
 * Pauses the animations of the element (and, with `subtree`, of everything inside it, as the sheet
 * hold reads them), so a spec can click it with `click({ force: true })` and assert while the exit
 * is held (WAVES §1.4). Pair it with `playAnimations`.
 */
export async function holdAnimations(locator: Locator, subtree = false): Promise<void> {
  await locator.evaluate((el, deep) => {
    el.getAnimations({ subtree: deep }).forEach((a) => a.pause());
  }, subtree);
}

/** Plays the animations `holdAnimations` paused. */
export async function playAnimations(locator: Locator, subtree = false): Promise<void> {
  await locator.evaluate((el, deep) => {
    el.getAnimations({ subtree: deep }).forEach((a) => a.play());
  }, subtree);
}
