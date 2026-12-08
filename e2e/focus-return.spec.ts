import { expect, test } from './support/test';
import type { BrowserContext, Locator, Page } from './support/test';
import { animationsSettled } from './support/controls';
import { enter, open, startSession } from './support/matrix';
import type { Cell } from './support/matrix';
import { SCREENS } from './support/screens';
import type { Session } from './support/screens';

// QA-69 (SPEC-petcare-003 5.10.6 S5-6, UQ-10): at 390 x 844, for every overlay state of support/screens.ts that
// has an `opener`, the state is opened from that control, Escape is pressed once, and focus is on the opener (or
// on `focusAfter`), never on `body`. A picker's open panel and a stacked child close first, and their opener is
// the parent's trigger. The opener is told apart from a stale focus by the overlay count: Escape closes one.
const CELL: Cell = {
  width: { w: 390, h: 844, touch: true },
  theme: 'light',
  label: '390/light',
};

// States a state's own steps do not make: they are entered (without the check) just before it.
const PREPARE: Record<string, string[]> = {
  // The For picker lists issues and symptoms, which this state makes in the demo.
  'S-41 add, For open': ['S-44 issues'],
  // The receipt is on an expense this state makes in the account.
  'S-47': ['S-18 spending'],
};

// States that need the calendar feed in a given state (an earlier state may have left it the other way).
const FEED: Record<string, boolean> = {
  // The link sheet opens only while the feed is off.
  'S-28 link sheet': false,
  // The turn-off dialog opens only while it is on.
  'S-28 turn-off dialog': true,
};

/** Puts the calendar feed switch in the wanted state through the real UI, and waits for the settled switch. */
async function setFeed(page: Page, on: boolean) {
  const feed = SCREENS.find((s) => s.id === 'S-28 link sheet');
  if (!feed?.opener) throw new Error('S-28 link sheet has no opener');
  await page.goto('/settings');
  await feed.ready(page);
  const sw = feed.opener(page);
  // The switch is enabled once the feed state has loaded (DEF-051); before that its "off" means nothing.
  await expect(sw).toBeEnabled();
  if ((await sw.getAttribute('aria-checked')) === String(on)) return;
  await sw.click();
  if (on) {
    // Turning it on opens the link sheet; Done closes it with the feed on.
    await page
      .getByRole('dialog', { name: 'Calendar' })
      .getByRole('button', { name: 'Done' })
      .click();
  } else {
    await page
      .getByRole('dialog', { name: 'Turn off the calendar feed?' })
      .getByRole('button', { name: 'Turn off calendar link' })
      .click();
  }
  await expect(sw).toHaveAttribute('aria-checked', String(on));
  await expect(page.locator(OVERLAYS)).toHaveCount(0);
}

const OVERLAYS = ':is(dialog[open], :popover-open)';

for (const session of ['demo', 'account'] as Session[]) {
  const states = SCREENS.filter(
    (s) => s.session === session && (s.widths ?? [390, 900, 1280]).includes(390),
  );
  const checked = states.filter((s) => s.opener);

  test.describe(`S5-6 ${session} session`, () => {
    let context: BrowserContext;
    let page: Page;

    test.beforeAll(async ({ browser }) => {
      ({ context, page } = await open(browser, CELL));
      await startSession(page, session);
    });
    test.afterAll(async () => {
      await context.close();
    });

    // DEF-035: the link sheet also closes with its Done button and its head x button; focus goes back to the switch.
    if (session === 'account') {
      const linkSheet = states.find((s) => s.id === 'S-28 link sheet');
      const closers: [string, (p: Page) => Locator][] = [
        [
          'Done',
          (p) => p.getByRole('dialog', { name: 'Calendar' }).getByRole('button', { name: 'Done' }),
        ],
        [
          'the x button',
          (p) => p.getByRole('dialog', { name: 'Calendar' }).getByRole('button', { name: 'Close' }),
        ],
      ];
      for (const [how, closer] of closers) {
        test(`S5-6 S-28 link sheet, closed with ${how}: focus returns to the opener, never to body`, async ({
          browser,
        }) => {
          test.setTimeout(180_000);
          if (!linkSheet?.opener) throw new Error('S-28 link sheet has no opener');
          await setFeed(page, false);
          await enter(page, linkSheet, browser);
          await animationsSettled(page);
          const overlays = page.locator(OVERLAYS);
          const opened = await overlays.count();
          expect(opened, 'an overlay is open').toBeGreaterThan(0);
          await closer(page).click();
          await expect(overlays).toHaveCount(opened - 1);
          await expect(linkSheet.opener(page)).toBeFocused();
          expect(await page.evaluate(() => document.activeElement === document.body)).toBe(false);
        });
      }
    }

    for (const screen of checked) {
      test(`S5-6 ${screen.id}: Escape returns focus to the opener, never to body`, async ({
        browser,
      }) => {
        test.setTimeout(180_000);
        if (screen.id in FEED) await setFeed(page, FEED[screen.id]);
        // A state that an earlier one prepares is entered first, in the session's order.
        for (const id of PREPARE[screen.id] ?? []) {
          const before = states.find((s) => s.id === id);
          if (!before) throw new Error(`${screen.id}: no prerequisite state ${id}`);
          await enter(page, before, browser);
        }
        await enter(page, screen, browser);
        await animationsSettled(page);

        const overlays = page.locator(OVERLAYS);
        const opened = await overlays.count();
        expect(opened, 'an overlay is open').toBeGreaterThan(0);

        await page.keyboard.press('Escape');

        // Proof the app settled: one overlay is gone, and focus is where it belongs.
        await expect(overlays).toHaveCount(opened - 1);
        const where = screen.focusAfter ?? screen.opener;
        if (!where) throw new Error(`${screen.id}: no opener`);
        const target = where(page);
        // `focusAfter` is for a gone opener only: a change that keeps the opener cannot hide behind it.
        if (screen.focusAfter && screen.opener) await expect(screen.opener(page)).toHaveCount(0);
        await expect(target).toBeFocused();
        expect(await page.evaluate(() => document.activeElement === document.body)).toBe(false);
      });
    }
  });
}
