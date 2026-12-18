import { expect, test } from './support/test';
import type { Page } from './support/test';
import { waitSynced } from './support/app';
import { pane } from './support/profile';
import { completion, pull, push, reminder, routine, startList, walkLog } from './support/lists';

// INC-petcare-001: short lists on a phone (Up next, Care, Recent activity) and the wide Home panels.
// The page clock is Thursday 17 December 2026, 12:00 in the account's time zone (UTC), locale en-US.
test.use({ timezoneId: 'UTC', locale: 'en-US' });

const PHONE = { width: 390, height: 844 };
const WIDE = { width: 1280, height: 800 };
// Rule NB-E2E: a profile's content is read from the selected panel, never from a hidden neighbour tab.
const rowsIn = (page: Page, area: string) => pane(page).locator(`[data-area="${area}"] .task`);
// The toast stays 5 seconds (home.spec.ts waits 10).
// The Undo toast stays five seconds; the page clock ends the hold at once.
const toastGone = async (page: Page) => {
  // The timer starts once the toast is drawn, and waits while the pointer is on it (the last click
  // can have left the pointer there): take the pointer away, let the app start the timer, then end it.
  await expect(page.locator('.toast')).toBeVisible();
  await page.mouse.move(0, 0);
  await page.evaluate(() => new Promise((resolve) => setTimeout(resolve, 0)));
  await page.clock.fastForward(6_000);
  await expect(page.locator('.toast')).toHaveCount(0);
};
const moreActions = (page: Page, title: string) =>
  page
    .getByLabel(new RegExp(`^More actions: ${title}`))
    .filter({ visible: true })
    .first();
const act = async (page: Page, title: string, action: string) => {
  await moreActions(page, title).click();
  await page.getByRole('button', { name: action, exact: true }).click();
};

test.describe('on a phone', () => {
  test.use({ viewport: PHONE, hasTouch: true });

  test('on a phone Up next shows three tasks and a See all link to the rest', async ({ page }) => {
    const pets = await startList(page, 'upnext');
    const momo = pets.Momo as string;
    await push(page, [
      reminder(momo, 'Ear drops', '2026-12-15'),
      reminder(momo, 'Flea tablet', '2026-12-16'),
      reminder(momo, 'Evening walk', '2026-12-17', '18:00'),
      reminder(momo, 'Heartworm tablet', '2026-12-17', '20:00'),
      reminder(momo, 'Nail trim', '2026-12-19'),
      reminder(momo, 'Weigh-in', '2026-12-20'),
      reminder(momo, 'Vet check', '2026-12-21'),
    ]);
    await pull(page, `/pets/${momo}?tab=overview`);
    const rows = rowsIn(page, 'upnext');
    await expect(rows).toHaveCount(3);
    await expect(rows.nth(0)).toContainText('Ear drops');
    await expect(rows.nth(1)).toContainText('Flea tablet');
    await expect(rows.nth(2)).toContainText('Evening walk');
    const link = page.getByRole('link', { name: '+4 more · See all' });
    await expect(link).toBeVisible();
    await link.click();
    await expect(page).toHaveURL(new RegExp(`/list\\?mode=upcoming&pet=${momo}`));
    await expect(page.getByRole('button', { name: 'Upcoming', pressed: true })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Momo', pressed: true })).toBeVisible();
  });

  test('Up next has no See all when nothing is hidden, and shows five from 860 px', async ({
    page,
  }) => {
    const pets = await startList(page, 'upnext2');
    const momo = pets.Momo as string;
    await push(page, [
      reminder(momo, 'Walk one', '2026-12-17', '18:00'),
      reminder(momo, 'Walk two', '2026-12-17', '19:00'),
      reminder(momo, 'Walk three', '2026-12-17', '20:00'),
    ]);
    await pull(page, `/pets/${momo}?tab=overview`);
    await expect(rowsIn(page, 'upnext')).toHaveCount(3);
    await expect(page.getByRole('link', { name: /more · See all/ })).toHaveCount(0);
    await push(page, [
      reminder(momo, 'Walk four', '2026-12-17', '21:00'),
      reminder(momo, 'Walk five', '2026-12-17', '22:00'),
      reminder(momo, 'Walk six', '2026-12-17', '22:30'),
      reminder(momo, 'Walk seven', '2026-12-17', '23:00'),
    ]);
    await page.setViewportSize(WIDE);
    await pull(page, `/pets/${momo}?tab=overview`);
    await expect(rowsIn(page, 'upnext')).toHaveCount(5);
    await expect(page.getByRole('link', { name: '+2 more · See all' })).toBeVisible();
  });

  test('a task done from the row menu stays struck while Undo shows, then leaves the list', async ({
    page,
  }) => {
    const pets = await startList(page, 'hold');
    const momo = pets.Momo as string;
    await push(
      page,
      ['Task A', 'Task B', 'Task C', 'Task D', 'Task E'].map((title, i) =>
        reminder(momo, title, '2026-12-17', `${13 + i}:00`),
      ),
    );
    await pull(page, `/pets/${momo}?tab=overview`);
    const rows = rowsIn(page, 'upnext');
    await expect(rows).toHaveCount(3);
    await act(page, 'Task A', 'Done');
    // Struck and in place while the toast offers Undo.
    await expect(page.locator('.toast')).toContainText('Done: Task A (Momo)');
    await expect(rows.nth(0)).toContainText('Task A');
    await expect(rows.nth(0)).toContainText('Done by you');
    await expect(rows).toHaveCount(3);
    await toastGone(page);
    await expect(pane(page).locator('[data-area="upnext"]')).not.toContainText('Task A');
    await expect(rows.nth(2)).toContainText('Task D');
    await expect(page.getByRole('link', { name: '+1 more · See all' })).toBeVisible();

    // The new first row, then Undo in the toast: the task is back in its place.
    await act(page, 'Task B', 'Done');
    await expect(rows.nth(0)).toContainText('Done by you');
    await page.locator('.toast').getByRole('button', { name: 'Undo' }).click();
    await expect(page.locator('.toast')).toHaveCount(0);
    await expect(rows.nth(0)).toContainText('Task B');
    await expect(rows.nth(0)).not.toContainText('Done by you');
    await waitSynced(page);
    const pulled = await (await page.request.get('/api/sync/pull')).json();
    const live = pulled.changes.filter(
      (c: { type: string; deletedAt: string | null }) =>
        c.type === 'reminderCompletion' && c.deletedAt === null,
    );
    expect(live).toHaveLength(1);
  });

  test('the Care tab folds done tasks into one line that opens the Done list', async ({ page }) => {
    const pets = await startList(page, 'care');
    const momo = pets.Momo as string;
    await push(
      page,
      ['Brush coat', 'Ear drops', 'Heartworm', 'Evening walk'].map((title, i) =>
        routine(momo, title, [`${13 + i}:00`], '2026-12-17', 'once'),
      ),
    );
    await pull(page, `/pets/${momo}?tab=care`);
    await expect(rowsIn(page, 'today')).toHaveCount(4);
    await act(page, 'Brush coat', 'Done');
    await act(page, 'Ear drops', 'Done');
    await act(page, 'Heartworm', 'Skip');
    await toastGone(page);
    await expect(rowsIn(page, 'today')).toHaveCount(1);
    await expect(rowsIn(page, 'today').first()).toContainText('Evening walk');
    await expect(pane(page).locator('[data-area="today"] .task.done')).toHaveCount(0);
    await expect(pane(page).locator('[data-area="today"]')).toContainText('3 of 4 done');
    await page.getByRole('link', { name: '3 done today · See all' }).click();
    await expect(page).toHaveURL(new RegExp(`/list\\?mode=done&pet=${momo}`));
    await expect(page.getByRole('button', { name: 'Done', pressed: true })).toBeVisible();
    const today = page.locator('details.dcard').filter({
      has: page.getByRole('heading', { level: 3, name: 'Today', exact: true }),
    });
    await expect(today.locator('.cnt')).toHaveText('· 3');
    await expect(today).toHaveAttribute('open', '');
    await expect(today.getByTestId('list-row')).toHaveCount(3);
    await expect(today.getByText('Done: Brush coat')).toBeVisible();
    await expect(today.getByText('Done: Ear drops')).toBeVisible();
    await expect(today.getByText('Skipped: Heartworm')).toBeVisible();
  });
});

test.describe('from 860 px', () => {
  test.use({ viewport: WIDE });

  test('from 860 px Home folds Done today into one line and This week links to the rest', async ({
    page,
  }) => {
    const pets = await startList(page, 'homewide', ['Momo', 'Biralo']);
    const [momo, biralo] = [pets.Momo as string, pets.Biralo as string];
    const [r1, r2] = await push(page, [
      routine(momo, 'Morning walk', ['07:00'], '2026-12-17', 'once'),
      routine(biralo, 'Morning brush', ['07:30'], '2026-12-17', 'once'),
    ]);
    await push(page, [
      completion(momo, r1 as string, '2026-12-17T07:00:00Z', '2026-12-17T08:00:00Z'),
      completion(biralo, r2 as string, '2026-12-17T07:30:00Z', '2026-12-17T08:05:00Z'),
      ...[18, 19, 20, 21, 22, 23, 24, 24].map((d, i) =>
        reminder(i % 2 ? momo : biralo, `Week task ${i + 1}`, `2026-12-${d}`, `0${i}:00`),
      ),
    ]);
    await pull(page, '/');
    const today = page.locator('[data-area="today"]');
    await expect(today.getByRole('link', { name: '2 done today · See all' })).toHaveAttribute(
      'href',
      /\/list\?mode=done/,
    );
    await expect(today.locator('.task.done')).toHaveCount(0);
    const week = page.locator('[data-area="week"]');
    await expect(week.getByRole('link', { name: '+3 more · See all' })).toHaveAttribute(
      'href',
      /\/list\?mode=upcoming/,
    );
    await expect(week.getByTestId('week-row')).toHaveCount(5);
  });

  test('Home keeps the order while Undo shows, then the done line counts the tick', async ({
    page,
  }) => {
    const pets = await startList(page, 'homehold');
    const momo = pets.Momo as string;
    const [done1] = await push(page, [
      routine(momo, 'Early walk', ['06:00'], '2026-12-17', 'once'),
    ]);
    await push(page, [
      completion(momo, done1 as string, '2026-12-17T06:00:00Z', '2026-12-17T07:00:00Z'),
      reminder(momo, 'First open', '2026-12-17', '08:00'),
      reminder(momo, 'Second open', '2026-12-17', '09:00'),
      reminder(momo, 'Third open', '2026-12-17', '10:00'),
    ]);
    await pull(page, '/');
    const today = page.locator('[data-area="today"]');
    await expect(today.getByRole('link', { name: '1 done today · See all' })).toBeVisible();
    await today.getByRole('button', { name: /^Mark done: First open/ }).click();
    const held = today.getByRole('button', { name: /^Mark not done: First open/ });
    await expect(held).toHaveAttribute('aria-pressed', 'true');
    await expect(today.locator('.task').first()).toContainText('First open');
    await toastGone(page);
    await expect(today).not.toContainText('First open');
    await expect(today.getByRole('link', { name: '2 done today · See all' })).toBeVisible();
  });

  test("the pet's Details is an open card at every width", async ({ page }) => {
    const pets = await startList(page, 'details');
    const momo = pets.Momo as string;
    const sizes = async () =>
      page.evaluate(() => {
        const pick = (name: string) => {
          const h = [...document.querySelectorAll('h2')].find((e) => e.textContent === name);
          const c = h ? getComputedStyle(h) : null;
          return c ? [c.fontFamily, c.fontSize, c.fontWeight] : null;
        };
        return { details: pick('Details'), upnext: pick('Up next') };
      });
    for (const size of [{ width: 390, height: 844 }, WIDE]) {
      await page.setViewportSize(size);
      await pull(page, `/pets/${momo}?tab=overview`);
      await expect(page.getByRole('heading', { level: 2, name: 'Details' })).toBeVisible();
      await expect(page.getByText('Species', { exact: true })).toBeVisible();
      await expect(page.locator('summary').filter({ hasText: /^Details/ })).toHaveCount(0);
      await expect(page.locator('summary').filter({ hasText: /^Up next/ })).toHaveCount(0);
      const s = await sizes();
      expect(s.details).toEqual(s.upnext);
    }
  });

  test('empty cards show their empty text and no See all', async ({ page }) => {
    const pets = await startList(page, 'empty');
    await pull(page, `/pets/${pets.Momo}?tab=overview`);
    await expect(page.getByText('Nothing left to do. Enjoy the quiet.')).toBeVisible();
    await expect(page.getByRole('link', { name: /See all/ })).toHaveCount(0);
    await page.getByRole('tab', { name: 'Health' }).click();
    await expect(
      page.getByText('Nothing logged yet. Meals, medications, grooming and notes show up here.'),
    ).toBeVisible();
    await expect(page.getByRole('link', { name: /See all/ })).toHaveCount(0);
    await page.getByRole('tab', { name: 'Care' }).click();
    await expect(page.getByRole('link', { name: /done today/ })).toHaveCount(0);
  });

  test('Recent activity shows the latest three on a phone and See all opens the full history', async ({
    page,
  }) => {
    const pets = await startList(page, 'recent');
    const momo = pets.Momo as string;
    await push(
      page,
      Array.from({ length: 8 }, (_, i) => walkLog(momo, `2026-12-17T0${i + 1}:00:00Z`, 10 + i)),
    );
    await page.setViewportSize({ width: 390, height: 844 });
    await pull(page, `/pets/${momo}?tab=health`);
    const rows = page.getByTestId('activity-row');
    await expect(rows).toHaveCount(3);
    await expect(rows.first()).toContainText('Walk, 17 min');
    await expect(page.getByRole('button', { name: 'Show more' })).toHaveCount(0);
    await page.getByRole('link', { name: 'See all' }).click();
    await expect(page.getByRole('button', { name: 'Done', pressed: true })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Momo', pressed: true })).toBeVisible();
    const cards = page.locator('details.dcard');
    await expect(cards).toHaveCount(1);
    await expect(cards.first()).toContainText('Today');
    await expect(cards.first().locator('.cnt')).toHaveText('· 8');
    await expect(cards.first().getByTestId('list-row')).toHaveCount(8);
    await expect(cards.first().getByTestId('list-row').first()).toContainText('17 min');
    await page.setViewportSize(WIDE);
    await pull(page, `/pets/${momo}?tab=health`);
    await expect(page.getByTestId('activity-row')).toHaveCount(8);
    await expect(page.getByRole('link', { name: 'See all' })).toBeVisible();
  });
});

test.describe('holding rows on a phone', () => {
  test.use({ viewport: PHONE, hasTouch: true });

  const five = (momo: string) =>
    ['Task A', 'Task B', 'Task C', 'Task D', 'Task E'].map((title, i) =>
      reminder(momo, title, '2026-12-17', `${13 + i}:00`),
    );

  test('several quick ticks hold every row in place until the last toast closes', async ({
    page,
  }) => {
    const pets = await startList(page, 'quick');
    const momo = pets.Momo as string;
    await push(page, five(momo));
    await pull(page, `/pets/${momo}?tab=care`);
    const rows = rowsIn(page, 'today');
    await expect(rows).toHaveCount(5);
    const boxes = async () => Promise.all([0, 1, 2, 3, 4].map((i) => rows.nth(i).boundingBox()));
    const before = await boxes();
    await act(page, 'Task A', 'Done');
    await act(page, 'Task C', 'Done');
    await act(page, 'Task D', 'Done');
    expect(await boxes()).toEqual(before);
    for (const title of ['Task A', 'Task C', 'Task D']) {
      await expect(pane(page).locator('[data-area="today"]')).toContainText(`${title}`);
    }
    await expect(
      pane(page).locator('[data-area="today"] .task').filter({ hasText: 'Done by you' }),
    ).toHaveCount(3);
    await toastGone(page);
    await expect(rows).toHaveCount(2);
    await expect(rows.nth(0)).toContainText('Task B');
    await expect(rows.nth(1)).toContainText('Task E');
    await expect(page.getByRole('link', { name: '3 done today · See all' })).toBeVisible();

    // On the list page a held row's check again deletes its completion.
    await page.getByRole('link', { name: '3 done today · See all' }).click();
    await page.getByRole('button', { name: 'Upcoming' }).click();
    const today = page.locator('details.dcard').filter({
      has: page.getByRole('heading', { level: 3, name: 'Today', exact: true }),
    });
    const check = (title: string) =>
      today.getByRole('button', { name: new RegExp(`^Mark (not )?done: ${title}`) });
    await check('Task B').click();
    await check('Task E').click();
    await check('Task B').click();
    await expect(check('Task B')).toHaveAttribute('aria-pressed', 'false');
    await expect(check('Task E')).toHaveAttribute('aria-pressed', 'true');
    await expect(page.locator('.toast').getByRole('button', { name: 'Undo' })).toBeVisible();
  });

  test('when held rows leave focus moves to the next row', async ({ page }) => {
    const pets = await startList(page, 'focus');
    const momo = pets.Momo as string;
    await push(page, five(momo));
    await pull(page, `/list?mode=upcoming&pet=${momo}`);
    const today = page.locator('details.dcard').filter({
      has: page.getByRole('heading', { level: 3, name: 'Today', exact: true }),
    });
    const first = today.getByRole('button', { name: /^Mark done: Task A/ });
    await first.focus();
    await page.keyboard.press('Space');
    await expect(page.locator('.toast')).toContainText('Done: Task A (Momo)');
    await toastGone(page);
    const next = today.getByRole('button', { name: /^Mark done: Task B/ });
    await expect(next).toBeVisible();
    await expect(next).toBeFocused();
    expect(await page.evaluate(() => document.activeElement === document.body)).toBe(false);

    // AC-222's second path (DEF-062): Done from the first Up next row's menu, by keyboard. The page
    // clock fakes animation frames, so focus is sampled on every task instead: from the key press
    // until the row has left, it never rests on the page body.
    await pull(page, `/pets/${momo}?tab=overview`);
    await expect(rowsIn(page, 'upnext').first()).toContainText('Task B');
    await moreActions(page, 'Task B').focus();
    await page.keyboard.press('Enter');
    const doneItem = page.getByRole('button', { name: 'Done', exact: true });
    await expect(doneItem).toBeVisible();
    await doneItem.focus();
    await page.evaluate(() => {
      const w = window as unknown as { bodyTasks: number; sampling: boolean };
      w.bodyTasks = 0;
      w.sampling = true;
      const channel = new MessageChannel();
      channel.port1.onmessage = () => {
        if (document.activeElement === document.body) w.bodyTasks += 1;
        if (w.sampling) channel.port2.postMessage(0);
      };
      channel.port2.postMessage(0);
    });
    await page.keyboard.press('Enter');
    await expect(page.locator('.toast')).toContainText('Done: Task B (Momo)');
    await toastGone(page);
    await expect(rowsIn(page, 'upnext').first()).toContainText('Task C');
    const bodyTasks = await page.evaluate(() => {
      const w = window as unknown as { bodyTasks: number; sampling: boolean };
      w.sampling = false;
      return w.bodyTasks;
    });
    expect(bodyTasks, 'tasks during which focus rested on the page body').toBe(0);
    await expect(moreActions(page, 'Task C')).toBeFocused();
  });

  test('with reduced motion a leaving row does not animate', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    const pets = await startList(page, 'motion');
    const momo = pets.Momo as string;
    await push(page, five(momo));
    await pull(page, `/pets/${momo}?tab=overview`);
    await act(page, 'Task A', 'Done');
    await toastGone(page);
    await expect(rowsIn(page, 'upnext').first()).toContainText('Task B');
    expect(
      await page.evaluate(
        () => document.getAnimations().filter((a) => a.effect && a.playState === 'running').length,
      ),
    ).toBe(0);
  });
});
