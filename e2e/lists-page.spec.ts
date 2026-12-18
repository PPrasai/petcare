import { expect, test } from './support/test';
import type { Page } from './support/test';
import { addPet, createInvite, signUp, waitSynced } from './support/app';
import { pane } from './support/profile';
import {
  FIXED,
  completion,
  pull,
  push,
  reminder,
  routine,
  startList,
  uuid7,
  walkLog,
} from './support/lists';
import type { Seed } from './support/lists';

// INC-petcare-001: the list page (/list). Page clock Thursday 17 December 2026, 12:00 in UTC, en-US.
test.use({ timezoneId: 'UTC', locale: 'en-US' });

const PHONE = { width: 390, height: 844 };
const WIDE = { width: 1280, height: 800 };
const norm = (s: string) => s.replace(/\s+/g, ' ').trim();
const titles = async (page: Page) =>
  (await page.locator('details.dcard > summary').allInnerTexts()).map(norm);
const card = (page: Page, name: string) =>
  page.locator('details.dcard').filter({
    has: page.getByRole('heading', { level: 3, name, exact: true }),
  });
const openStates = (page: Page) =>
  page.locator('details.dcard').evaluateAll((els) => els.map((e) => e.hasAttribute('open')));

/** AC-209 world: two daily walks, an overdue reminder, a meal routine and an archived pet. */
async function upcomingWorld(page: Page) {
  const pets = await startList(page, 'upc');
  const momo = pets.Momo as string;
  const [old] = await push(page, [
    {
      type: 'pet',
      fields: { name: 'Old Rex', species: 'dog', archivedAt: '2026-11-01T00:00:00Z' },
    },
  ]);
  await push(page, [
    routine(momo, 'Walk', ['08:00', '18:00'], '2026-12-17'),
    reminder(momo, 'Ear drops', '2026-12-15', '09:00'),
    {
      type: 'careRoutine',
      fields: {
        petId: momo,
        kind: 'feeding',
        title: 'Breakfast',
        active: true,
        schedule: { tz: 'UTC', kind: 'daily', startOn: '2026-12-17', times: ['07:00'] },
      },
    },
    routine(old as string, 'Old walk', ['10:00'], '2026-12-17'),
  ]);
  return { momo, pets };
}

/** AC-214 world: Done entries over many periods. */
function doneWorld(momo: string, biralo: string): Seed[] {
  const at = (d: string, i = 0) =>
    `${d}T${String(8 + (i % 10)).padStart(2, '0')}:${String(i).padStart(2, '0')}:00Z`;
  const many = (n: number, day: (i: number) => string, pet = momo) =>
    Array.from({ length: n }, (_, i) => walkLog(pet, at(day(i), i), 10 + i));
  return [
    ...many(2, () => '2026-12-17'),
    ...many(1, () => '2026-12-16'),
    ...many(1, () => '2026-12-14'),
    ...many(23, (i) => `2026-12-${String(6 + (i % 7)).padStart(2, '0')}`),
    ...many(2, () => '2026-12-03'),
    ...many(4, () => '2026-11-10'),
    ...many(1, () => '2026-03-02'),
    ...many(1, () => '2025-06-01'),
    ...many(1, () => '2024-06-01'),
    ...many(1, () => '2026-12-09', biralo),
    ...many(1, () => '2025-06-01', biralo),
  ];
}

test.describe('at 390', () => {
  test.use({ viewport: PHONE, hasTouch: true });

  test('Upcoming groups the next 30 days with Overdue and Today open', async ({ page }) => {
    const { momo } = await upcomingWorld(page);
    await pull(page, `/list?mode=upcoming&pet=${momo}`);
    await expect(page.locator('details.dcard').first()).toBeVisible();
    expect(await titles(page)).toEqual([
      'Overdue · 1',
      'Today · 2',
      'Tomorrow · 2',
      'Later this week · 2',
      'Next week · 14',
      'Later · 41',
    ]);
    expect(await openStates(page)).toEqual([true, true, false, false, false, false]);
    await expect(card(page, 'Overdue').getByTestId('list-row')).toHaveCount(1);
    await expect(card(page, 'Today').getByTestId('list-row')).toHaveCount(2);
    await expect(page.getByText('Breakfast')).toHaveCount(0);
    await expect(page.getByText('Old walk')).toHaveCount(0);
    await expect(page.getByRole('button', { name: /^Show more/ })).toHaveCount(0);
  });

  test('scrolling an open group loads twenty more until the group ends', async ({ page }) => {
    const { momo } = await upcomingWorld(page);
    await pull(page, `/list?mode=upcoming&pet=${momo}`);
    const later = card(page, 'Later');
    await later.locator('summary').click();
    const rows = later.getByTestId('list-row');
    const status = later.getByRole('status');
    await expect(rows).toHaveCount(20);
    await expect(status).toHaveText('Showing 20 of 41');
    await rows.last().scrollIntoViewIfNeeded();
    await expect(rows).toHaveCount(40);
    await expect(status).toHaveText('Showing 40 of 41');
    await rows.last().scrollIntoViewIfNeeded();
    await expect(rows).toHaveCount(41);
    await expect(status).toHaveText('That’s everything');
    await expect(page.getByRole('button', { name: /Show more|Loading/ })).toHaveCount(0);
  });

  test('tabbing to the last loaded row loads the next page and keeps focus', async ({ page }) => {
    const { momo } = await upcomingWorld(page);
    await pull(page, `/list?mode=upcoming&pet=${momo}`);
    const later = card(page, 'Later');
    await later.locator('summary').click();
    const checks = later.getByTestId('list-check');
    await expect(checks).toHaveCount(20);
    await checks.nth(18).focus();
    await page.keyboard.press('Tab');
    const twentieth = checks.nth(19);
    await expect(twentieth).toBeFocused();
    await expect(later.getByTestId('list-row')).toHaveCount(40);
    await expect(twentieth).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(checks.nth(20)).toBeFocused();
    await expect(later.getByRole('status')).toHaveText('Showing 40 of 41');
    expect(await page.evaluate(() => document.activeElement === document.body)).toBe(false);
  });

  test('Back returns to the same open groups, rows and scroll position', async ({ page }) => {
    const { momo } = await upcomingWorld(page);
    await pull(page, `/list?mode=upcoming&pet=${momo}`);
    await card(page, 'Today').locator('summary').click();
    await card(page, 'Next week').locator('summary').click();
    const later = card(page, 'Later');
    await later.locator('summary').click();
    const rows = later.getByTestId('list-row');
    await rows.last().scrollIntoViewIfNeeded();
    await expect(rows).toHaveCount(40);
    await rows.nth(29).evaluate((el) => el.scrollIntoView({ block: 'start' }));
    await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(0);
    // With row 30 at the top the end of the group is near, so the last page loads on its own.
    await expect(rows).toHaveCount(41);
    const loaded = 41;
    const before = await page.evaluate(() => window.scrollY);
    const entries = await page.evaluate(() => window.history.length);
    await page
      .getByRole('navigation', { name: 'Main' })
      .getByRole('link', { name: 'Home' })
      .click();
    await expect(page.getByTestId('pet-row').first()).toBeVisible();
    await page.goBack();
    await expect(card(page, 'Later').getByTestId('list-row')).toHaveCount(loaded);
    expect(await openStates(page)).toEqual([true, false, false, false, true, true]);
    const row = await rows.first().boundingBox();
    await expect
      .poll(async () => Math.abs((await page.evaluate(() => window.scrollY)) - before))
      .toBeLessThanOrEqual((row?.height ?? 60) + 1);
    // Opening groups added no entry: one entry for Home.
    expect(await page.evaluate(() => window.history.length)).toBe(entries + 1);
  });

  test('the switch changes modes on a phone and both columns show from 860 px', async ({
    page,
  }) => {
    const { momo } = await upcomingWorld(page);
    await push(page, [walkLog(momo, '2026-12-17T09:00:00Z')]);
    await pull(page, `/list?mode=upcoming&pet=${momo}`);
    const length = await page.evaluate(() => window.history.length);
    const show = page.getByRole('group', { name: 'Show' });
    await show.getByRole('button', { name: 'Done' }).click();
    await expect(page).toHaveURL(/mode=done/);
    await expect(show.getByRole('button', { name: 'Done' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    await expect(page.locator('[data-area="done"]')).toBeVisible();
    await expect(page.locator('[data-area="upcoming"]')).toHaveCount(0);
    await page.keyboard.press('ArrowLeft');
    await page.keyboard.press('Space');
    await expect(page).toHaveURL(/mode=upcoming/);
    expect(await page.evaluate(() => window.history.length)).toBe(length);
    await page.setViewportSize(WIDE);
    await pull(page, '/list?mode=done');
    await expect(page.getByRole('group', { name: 'Show' })).toHaveCount(0);
    await expect(page.locator('[data-area="upcoming"]')).toBeVisible();
    await expect(page.locator('[data-area="done"]')).toBeVisible();
    await expect(page.getByRole('heading', { level: 2, name: 'Upcoming' })).toBeVisible();
    await expect(page.getByRole('heading', { level: 2, name: 'Done' })).toBeFocused();
  });

  test('Done groups history by period and opens only the latest group', async ({ page }) => {
    const pets = await startList(page, 'done', ['Momo', 'Biralo']);
    const [momo, biralo] = [pets.Momo as string, pets.Biralo as string];
    await push(page, doneWorld(momo, biralo));
    await pull(page, `/list?mode=done&pet=${momo}`);
    await expect(page.locator('details.dcard').first()).toBeVisible();
    // The records arrive in pages: wait for the last group.
    await expect.poll(() => titles(page), { timeout: 15_000 }).toHaveLength(9);
    expect(await titles(page)).toEqual([
      'Today · 2',
      'Yesterday · 1',
      'Earlier this week · 1',
      'Last week · 23',
      'Earlier this month · 2',
      'Last month · 4',
      'Earlier this year · 1',
      '2025 · 1',
      '2024 · 1',
    ]);
    expect(await openStates(page)).toEqual([
      true,
      false,
      false,
      false,
      false,
      false,
      false,
      false,
      false,
    ]);
    await page.getByRole('button', { name: 'Biralo', exact: true }).click();
    await expect.poll(() => titles(page)).toEqual(['Last week · 1', '2025 · 1']);
    await expect(card(page, 'Last week')).toHaveAttribute('open', '');
  });

  test('Undo on a Done row brings the task back and the deletion syncs', async ({ page }) => {
    const pets = await startList(page, 'undo');
    const momo = pets.Momo as string;
    const [r] = await push(page, [routine(momo, 'Evening walk', ['11:00'], '2026-12-17', 'once')]);
    await push(page, [
      completion(momo, r as string, '2026-12-17T11:00:00Z', '2026-12-17T11:58:00Z'),
    ]);
    await pull(page, `/list?mode=done&pet=${momo}`);
    await page.getByRole('button', { name: 'Undo Done: Evening walk (Momo)' }).click();
    await expect(page.locator('.toast')).toContainText('Undone: Evening walk (Momo)');
    await expect(page.locator('.toast').getByRole('button', { name: 'Undo' })).toHaveCount(0);
    await expect(page.getByTestId('list-row')).toHaveCount(0);
    await page.getByRole('button', { name: 'Upcoming' }).click();
    await expect(card(page, 'Today').getByText('Evening walk')).toBeVisible();
    await waitSynced(page);
    const pulled = await (await page.request.get('/api/sync/pull')).json();
    const live = pulled.changes.filter(
      (c: { type: string; deletedAt: string | null }) =>
        c.type === 'careCompletion' && c.deletedAt === null,
    );
    expect(live).toHaveLength(0);
  });

  test('Upcoming and Done each explain an empty list', async ({ page }) => {
    const pets = await startList(page, 'emptylists');
    await pull(page, `/list?mode=upcoming&pet=${pets.Momo}`);
    await expect(page.getByText('Nothing coming up in the next 30 days.')).toBeVisible();
    await page.getByRole('button', { name: 'Done', exact: true }).click();
    await expect(
      page.getByText('Nothing done yet. Ticked tasks and logs show up here.'),
    ).toBeVisible();
    await expect(page.locator('details.dcard')).toHaveCount(0);
    await expect(page.getByRole('button', { name: /Show more/ })).toHaveCount(0);
    await expect(page.getByRole('status').filter({ hasText: /Showing|everything/ })).toHaveCount(0);
  });

  test('the list page opens offline and a tick and an Undo sync on reconnect', async ({
    page,
    context,
  }) => {
    const pets = await startList(page, 'offl');
    const momo = pets.Momo as string;
    const [r] = await push(page, [
      routine(momo, 'Walk one', ['06:00'], '2026-12-17', 'once'),
      ...['Drops', 'Pills', 'Brush', 'Trim', 'Bath'].map((title, i) =>
        reminder(momo, title, '2026-12-17', `1${3 + i}:00`),
      ),
    ]);
    await push(page, [
      completion(momo, r as string, '2026-12-17T06:00:00Z', '2026-12-17T07:00:00Z'),
    ]);
    await pull(page, `/pets/${momo}?tab=overview`);
    await expect(pane(page).locator('.task').filter({ hasText: 'Drops' })).toBeVisible();
    await context.setOffline(true);
    await page.reload();
    await page
      .getByRole('link', { name: /See all/ })
      .first()
      .click();
    await expect(card(page, 'Today')).toBeVisible();
    await card(page, 'Today')
      .getByRole('button', { name: /^Mark done: Drops/ })
      .click();
    await expect(page.getByTestId('pending-count')).not.toHaveAttribute('data-count', '0');
    await page.getByRole('button', { name: 'Done', exact: true }).click();
    await page.getByRole('button', { name: 'Undo Done: Walk one (Momo)' }).click();
    await context.setOffline(false);
    await waitSynced(page);
    const pulled = await (await page.request.get('/api/sync/pull')).json();
    const live = (type: string) =>
      pulled.changes.filter(
        (c: { type: string; deletedAt: string | null }) => c.type === type && c.deletedAt === null,
      );
    expect(live('careCompletion')).toHaveLength(0);
    expect(live('reminderCompletion')).toHaveLength(1);
  });

  test('new controls have full hit targets and nothing overflows at 390', async ({ page }) => {
    const pets = await startList(page, 'hit');
    const momo = pets.Momo as string;
    const long = 'A very long task title that goes on and on until sixty chars';
    await push(page, [
      reminder(momo, long, '2026-12-17', '13:00'),
      reminder(momo, 'Second', '2026-12-17', '14:00'),
      reminder(momo, 'Third', '2026-12-17', '15:00'),
      reminder(momo, 'Fourth', '2026-12-17', '16:00'),
      walkLog(momo, '2026-12-17T09:00:00Z'),
    ]);
    const probe = async (locator: ReturnType<Page['locator']>, size: number) => {
      const box = await locator.first().boundingBox();
      expect(box).not.toBeNull();
      const b = box as { width: number; height: number };
      expect(b.width).toBeGreaterThanOrEqual(size - 1);
      expect(b.height).toBeGreaterThanOrEqual(size - 1);
    };
    const overflow = () =>
      page.evaluate(() => ({
        sideways: document.documentElement.scrollWidth > window.innerWidth,
        wide: [...document.querySelectorAll('body *')].some(
          (e) => e.getBoundingClientRect().right > window.innerWidth + 1,
        ),
      }));
    await pull(page, `/pets/${momo}?tab=overview`);
    await probe(page.getByRole('link', { name: /more · See all/ }), 44);
    expect(await overflow()).toEqual({ sideways: false, wide: false });
    await pull(page, `/list?mode=upcoming`);
    await probe(page.getByRole('button', { name: 'All pets', exact: true }), 44);
    await probe(page.getByRole('group', { name: 'Show' }).getByRole('button'), 44);
    await probe(page.locator('details.dcard > summary'), 44);
    expect(await overflow()).toEqual({ sideways: false, wide: false });
    await page.getByRole('button', { name: 'Done', exact: true }).click();
    await expect(page.getByTestId('list-row').first()).toBeVisible();
    expect(await overflow()).toEqual({ sideways: false, wide: false });
  });

  test("a group card's title looks like a card title and does not move when it opens", async ({
    page,
  }) => {
    const pets = await startList(page, 'title', ['Momo', 'Biralo']);
    const [momo, biralo] = [pets.Momo as string, pets.Biralo as string];
    await push(page, doneWorld(momo, biralo));
    const style = (name: string) =>
      page.evaluate((n) => {
        // The profile's selected panel when there is one (Rule NB-E2E), else the whole page (/list).
        const root = document.querySelector('[role="tabpanel"]') ?? document;
        const h = [...root.querySelectorAll('h2, h3')].find((e) => e.textContent === n);
        const c = h ? getComputedStyle(h) : null;
        return c ? [c.fontFamily, c.fontSize, c.fontWeight] : null;
      }, name);
    for (const [size, px] of [
      [PHONE, '19px'],
      [WIDE, '17px'],
    ] as const) {
      await page.setViewportSize(size);
      await pull(page, `/pets/${momo}?tab=overview`);
      // DEF-087: `style` reads at once; the selected panel renders after the navigation is in.
      await expect(pane(page).getByRole('heading', { name: 'Up next', exact: true })).toBeVisible();
      const upnext = await style('Up next');
      await pull(page, `/list?mode=done&pet=${momo}`);
      const group = card(page, 'Last week');
      await expect(group).toBeVisible();
      // The records arrive in pages: measure once the whole group is in.
      await expect(group.locator('.cnt')).toHaveText('· 23');
      expect(await style('Last week')).toEqual(upnext);
      expect((upnext as string[])[1]).toBe(px);
      const geometry = () =>
        group.evaluate((el) => {
          const t = el.querySelector('.ttl')?.getBoundingClientRect();
          const c = el.querySelector('.cnt');
          const r = c?.getBoundingClientRect();
          return {
            t: t && [t.x, t.y, t.width, t.height],
            c: c?.textContent,
            r: r && [r.x, r.width],
          };
        });
      if (await group.evaluate((el) => el.hasAttribute('open'))) {
        await group.locator('summary').click();
      }
      const closed = await geometry();
      await group.locator('summary').click();
      await expect(group.getByTestId('list-row').first()).toBeVisible();
      expect(await geometry()).toEqual(closed);
      await group.locator('summary').click();
      await expect(group.getByTestId('list-row')).toHaveCount(0);
      expect(await geometry()).toEqual(closed);
    }
  });

  test('an unknown pet in the address shows all pets', async ({ page }) => {
    await startList(page, 'unknown');
    await pull(page, `/list?mode=done&pet=${uuid7()}`);
    await expect(page.getByRole('heading', { level: 1, name: 'All pets' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'All pets', pressed: true })).toBeVisible();
    await expect(page).not.toHaveURL(/pet=/);
  });
});

test.describe('from 860 px', () => {
  test.use({ viewport: WIDE });

  test('from 860 px both columns fit the window and scroll on their own', async ({ page }) => {
    const pets = await startList(page, 'fit');
    const momo = pets.Momo as string;
    await push(page, [
      ...Array.from({ length: 60 }, (_, i) =>
        reminder(
          momo,
          `Task ${i + 1}`,
          new Date(Date.UTC(2026, 11, 18 + Math.floor(i / 4))).toISOString().slice(0, 10),
          `0${i % 4}:00`,
        ),
      ),
      ...Array.from({ length: 60 }, (_, i) =>
        walkLog(
          momo,
          `2026-12-${String(6 + (i % 7)).padStart(2, '0')}T${String(8 + (i % 10)).padStart(2, '0')}:${String(i % 60).padStart(2, '0')}:00Z`,
        ),
      ),
    ]);
    for (const size of [
      { width: 900, height: 720 },
      { width: 1280, height: 720 },
      { width: 1920, height: 1080 },
    ]) {
      await page.setViewportSize(size);
      await pull(page, `/list?mode=upcoming&pet=${momo}`);
      await expect(page.locator('[data-area="done"] details.dcard').first()).toBeVisible();
      for (const g of ['Later', 'Last week']) {
        const c = card(page, g).first();
        if ((await c.getAttribute('open')) === null) await c.locator('summary').click();
      }
      const fits = await page.evaluate(() => {
        const main = document.querySelector('main');
        return {
          doc: document.documentElement.scrollHeight - window.innerHeight,
          main: main ? main.scrollHeight - main.clientHeight : 0,
        };
      });
      expect(fits.doc).toBeLessThanOrEqual(1);
      expect(fits.main).toBeLessThanOrEqual(1);
      await expect
        .poll(() =>
          page
            .locator('[data-area][data-scroll-root]')
            .evaluateAll((els) => els.map((e) => e.scrollHeight > e.clientHeight)),
        )
        .toEqual([true, true]);
    }
  });
});

test.describe('who may undo', () => {
  test.use({ viewport: PHONE, hasTouch: true });

  test('who may undo follows the delete permission', async ({ page, browser }) => {
    await page.clock.install({ time: FIXED });
    await signUp(page, 'owner');
    await addPet(page, 'Momo');
    await waitSynced(page);
    const contexts: { close: () => Promise<void> }[] = [];
    const join = async (role: 'Caretaker' | 'Viewer') => {
      await page.goto('/household');
      await createInvite(page, role);
      const code = (await page.getByTestId('invite-code').textContent()) ?? '';
      const ctx = await browser.newContext({
        timezoneId: 'UTC',
        locale: 'en-US',
        viewport: PHONE,
        hasTouch: true,
      });
      contexts.push(ctx);
      const other = await ctx.newPage();
      await other.clock.install({ time: FIXED });
      await signUp(other, role.toLowerCase());
      await other.goto('/join');
      await other.getByLabel('Invite code').fill(code.toLowerCase());
      await other.getByRole('button', { name: 'Check code' }).click();
      await other.getByRole('button', { name: 'Join household' }).click();
      await expect(other.getByRole('navigation', { name: 'Main' })).toBeVisible();
      return other;
    };
    const caretaker = await join('Caretaker');
    const viewer = await join('Viewer');
    await page.goto('/');
    const pulled = await (await page.request.get('/api/sync/pull')).json();
    const momo = pulled.changes.find((c: { type: string }) => c.type === 'pet').id as string;
    const [a] = await push(page, [
      routine(momo, 'Owner task', ['06:00'], '2026-12-17', 'once'),
      routine(momo, 'Caretaker task', ['06:30'], '2026-12-17', 'once'),
    ]);
    await push(page, [
      completion(momo, a as string, '2026-12-17T06:00:00Z', '2026-12-17T07:00:00Z'),
    ]);
    // The caretaker's own tick goes through the app, so it is theirs.
    await caretaker.goto(`/list?mode=upcoming&pet=${momo}`);
    await caretaker.getByRole('button', { name: /^Mark done: Caretaker task/ }).click();
    await waitSynced(caretaker);
    await page.goto(`/list?mode=done&pet=${momo}`);
    await expect(page.getByRole('button', { name: /^Undo Done:/ })).toHaveCount(2);
    await caretaker.goto(`/list?mode=done&pet=${momo}`);
    await expect(caretaker.getByTestId('list-row').first()).toBeVisible();
    await expect(caretaker.getByRole('button', { name: /^Undo Done:/ })).toHaveCount(1);
    await expect(
      caretaker.getByRole('button', { name: 'Undo Done: Caretaker task (Momo)' }),
    ).toBeVisible();
    await viewer.goto(`/list?mode=done&pet=${momo}`);
    await expect(viewer.getByTestId('list-row').first()).toBeVisible();
    await expect(viewer.getByRole('button', { name: /^Undo / })).toHaveCount(0);
    await viewer.goto(`/list?mode=upcoming&pet=${momo}`);
    await expect(viewer.getByTestId('list-check')).toHaveCount(0);
    for (const c of contexts) await c.close();
    await expect(page.locator('.toast')).toHaveCount(0);
  });
});
