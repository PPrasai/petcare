import { expect, test } from './support/test';
import type { BrowserContext, Page } from './support/test';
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

const OVERLAYS = ':is(dialog[open], :popover-open)';

for (const session of ['demo', 'account'] as Session[]) {
  const states = SCREENS.filter(
    (s) => s.session === session && (s.widths ?? [390, 900, 1280]).includes(390),
  );
  const checked = states.filter((s) => s.opener);

  test.describe.serial(`S5-6 ${session} session`, () => {
    let context: BrowserContext;
    let page: Page;

    test.beforeAll(async ({ browser }) => {
      ({ context, page } = await open(browser, CELL));
      await startSession(page, session);
    });
    test.afterAll(async () => {
      await context.close();
    });

    for (const screen of checked) {
      test(`S5-6 ${screen.id}: Escape returns focus to the opener, never to body`, async ({
        browser,
      }) => {
        test.setTimeout(180_000);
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
        await expect(target).toBeFocused();
        expect(await page.evaluate(() => document.activeElement === document.body)).toBe(false);
      });
    }
  });
}
