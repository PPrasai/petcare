import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { expect, test } from './support/test';
import type { Page } from './support/test';
import { addPet, addReminder, signUp } from './support/app';
import { settleAnimations } from './support/motion';

// PR 4, QA-80 (AS-002): the motion budget, Chromium at 390 x 844, touch, CPU slowed 4x. Window (b) is the
// settle or exit animation, from the first frame after the commit's render to its end (the end is
// `settleAnimations` returning); the 95th-percentile frame interval is at most 25 ms [A: AS-002 QA-80].
// The commit's own task is recorded as a reading, not gated (`tapToMarkMs`).
test.use({
  reducedMotion: 'no-preference',
  viewport: { width: 390, height: 844 },
  hasTouch: true,
  isMobile: true,
});

const FRAME_BUDGET_MS = 25;
/** `features/shared/toast.ts` TOAST_MS: the Undo window, driven by `page.clock`, never waited for. */
const TOAST_MS = 5000;
const EVIDENCE = process.env.PR4_PERF_OUT ?? '.aeom/evidence/pr4-perf-m4.json';

// ---- M3-6 (sprint 09t, slice M3: the swipe windows) goes above this line. ----

// ---- M4-3 (sprint 14t, slice M4: sheet close, row delete and the Home re-sort) ----

interface Frames {
  times: number[];
  rows: [string, number][][];
  startIdx: number;
  markAt: number;
  tapAt: number;
}
declare global {
  interface Window {
    __fr: Frames & { on: boolean };
    __realRaf: typeof requestAnimationFrame;
    __realNow: () => number;
  }
}

type Kind = 'sheet' | 'row' | 'resort';

/** The real frame clock, kept before `page.clock` can fake `requestAnimationFrame` and `performance.now`. */
function keepRealClock() {
  window.__realRaf = window.requestAnimationFrame.bind(window);
  window.__realNow = performance.now.bind(performance);
}

/**
 * Starts recording a frame time per `requestAnimationFrame` (and, for the re-sort, each pet row's
 * `offsetTop`). The window opens at the first mutation that shows the commit has rendered:
 * a dialog losing `[open]` (sheet), a `.leaving` row (row), the live toast gone (re-sort).
 */
function startRecorder(args: { kind: Kind; pets: string[] }) {
  const { kind, pets } = args;
  const realNow = window.__realNow;
  const fr = { times: [], rows: [], startIdx: -1, markAt: 0, tapAt: 0, on: true } as Frames & {
    on: boolean;
  };
  window.__fr = fr;
  document.addEventListener('pointerup', () => (fr.tapAt = realNow()), {
    capture: true,
    once: true,
  });
  const snap = (): [string, number][] =>
    Array.from(document.querySelectorAll<HTMLElement>('[data-testid="pet-row"]')).map((r) => [
      pets.find((p) => (r.textContent ?? '').includes(p)) ?? '?',
      r.offsetTop,
    ]);
  const loop = () => {
    if (!fr.on) return;
    fr.times.push(realNow());
    if (kind === 'resort') fr.rows.push(snap());
    window.__realRaf(loop);
  };
  window.__realRaf(loop);
  const mark = () => {
    if (fr.startIdx >= 0) return;
    fr.startIdx = fr.times.length;
    fr.markAt = realNow();
  };
  const check = () => {
    if (kind === 'sheet') {
      if (Array.from(document.querySelectorAll('dialog')).some((d) => !d.hasAttribute('open'))) {
        mark();
      }
    } else if (kind === 'row') {
      if (document.querySelector('li.line.leaving')) mark();
    } else if (!document.querySelector('.toast:not(.leaving)')) {
      mark();
    }
  };
  new MutationObserver(check).observe(document.body, {
    subtree: true,
    childList: true,
    attributes: true,
    characterData: true,
  });
}

interface Reading {
  frames: number;
  p95Ms: number;
  maxMs: number;
  tapToMarkMs: number;
  rowsStable?: boolean;
}

const p95 = (values: number[]): number => {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.max(0, Math.ceil(sorted.length * 0.95) - 1)] ?? 0;
};

/** Records one window: arms the recorder, runs `act` (which must end its action), settles, reads. */
async function measure(
  page: Page,
  kind: Kind,
  pets: string[],
  act: () => Promise<void>,
): Promise<{ reading: Reading; frames: Frames }> {
  await page.evaluate(startRecorder, { kind, pets });
  await act();
  await settleAnimations(page);
  const frames = await page.evaluate(() => {
    window.__fr.on = false;
    return window.__fr as Frames;
  });
  expect(frames.startIdx, 'the commit never rendered, so no window opened').toBeGreaterThanOrEqual(
    0,
  );
  const times = frames.times.slice(frames.startIdx);
  const intervals = times.slice(1).map((t, i) => t - (times[i] ?? t));
  expect(intervals.length, 'the window held too few frames to read').toBeGreaterThan(2);
  return {
    frames,
    reading: {
      frames: times.length,
      p95Ms: p95(intervals),
      maxMs: Math.max(...intervals),
      tapToMarkMs: frames.markAt - frames.tapAt,
    },
  };
}

const rows = (page: Page) => page.getByTestId('pet-row');

/** As `home.spec.ts`: Momo leads by one overdue task, so one tick on Momo ties them and the name puts Biralo first. */
async function twoPets(page: Page) {
  const reminders = async (pet: string, titles: string[]) => {
    await page.getByRole('link', { name: 'Home', exact: true }).first().click();
    await rows(page).filter({ hasText: pet }).click();
    await page.getByRole('tab', { name: 'Care' }).click();
    for (const title of titles) {
      await addReminder(page, { title, repeat: 'Once', time: '00:01' });
      await expect(page.getByTestId('reminder-row').filter({ hasText: title })).toBeVisible();
    }
  };
  await addPet(page, 'Momo');
  await reminders('Momo', ['Breakfast', 'Evening walk']);
  await addReminder(page, { title: 'Medicine drops', repeat: 'Once', daysAgo: 1, time: '00:01' });
  await expect(
    page.getByTestId('reminder-row').filter({ hasText: 'Medicine drops' }),
  ).toBeVisible();
  await addPet(page, 'Biralo');
  await reminders('Biralo', ['Supper', 'Brushing']);
  await page.getByRole('link', { name: 'Home', exact: true }).first().click();
  await expect(rows(page).first()).toContainText('Momo');
  await expect(rows(page).nth(1)).toContainText('Biralo');
}

test('M4-3: a sheet close, a row delete and the Home re-sort stay within the frame budget', async ({
  page,
  browserName,
}) => {
  test.skip(browserName !== 'chromium', 'QA-80 reads Chromium (CDP CPU throttle)');
  await page.addInitScript(keepRealClock);
  await signUp(page, 'perf-m4');
  await twoPets(page);

  // Momo's Health tab gets three vaccinations, for the row delete.
  await rows(page).filter({ hasText: 'Momo' }).click();
  await page.getByRole('tab', { name: 'Health' }).click();
  for (const name of ['Alpha', 'Beta', 'Gamma']) {
    await page.getByRole('button', { name: 'Add a vaccination' }).click();
    await page.getByLabel('Vaccine', { exact: true }).fill(name);
    await page.getByRole('button', { name: 'Add vaccination' }).click();
    await expect(
      page.locator('ul[aria-label="Vaccinations"] li.line', { hasText: name }),
    ).toHaveCount(1);
  }
  await settleAnimations(page);

  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });

  // One sheet close.
  await page.getByTestId('log-open').filter({ visible: true }).tap();
  const sheet = page.getByRole('dialog', { name: 'Log something' });
  await expect(sheet).toBeVisible();
  await settleAnimations(page);
  const closed = await measure(page, 'sheet', [], async () => {
    await sheet.getByRole('button', { name: 'Close' }).tap();
  });

  // One row delete.
  const deleted = await measure(page, 'row', [], async () => {
    await page.getByRole('button', { name: 'Delete Alpha' }).tap();
  });

  // The Home re-sort after the hold: one tick on Momo's top task ties the pets; Biralo leads once the toast goes.
  await page.getByRole('link', { name: 'Home', exact: true }).first().click();
  await expect(rows(page).first()).toContainText('Momo');
  await page.clock.install();
  await rows(page).filter({ hasText: 'Momo' }).getByTestId('task-check').tap();
  await expect(page.locator('.toast:not(.leaving)')).toContainText('Done:');
  await expect(rows(page).first()).toContainText('Momo');
  await settleAnimations(page);
  const sorted = await measure(page, 'resort', ['Momo', 'Biralo'], async () => {
    await page.clock.runFor(TOAST_MS);
  });
  await expect(rows(page).first()).toContainText('Biralo');
  const finalRows = await page.evaluate(() =>
    Array.from(document.querySelectorAll<HTMLElement>('[data-testid="pet-row"]')).map(
      (r) => [(r.textContent ?? '').includes('Momo') ? 'Momo' : 'Biralo', r.offsetTop] as const,
    ),
  );
  // Transform only: from the first frame on, every row's layout position is already its final one.
  const stable = sorted.frames.rows
    .slice(sorted.frames.startIdx)
    .every((frame) =>
      finalRows.every(([name, top]) => frame.find(([n]) => n === name)?.[1] === top),
    );
  sorted.reading.rowsStable = stable;

  await mkdir(path.dirname(EVIDENCE), { recursive: true });
  await writeFile(
    EVIDENCE,
    `${JSON.stringify(
      {
        slice: 'M4',
        qa: 'QA-80',
        budgetMs: FRAME_BUDGET_MS,
        cpuThrottle: 4,
        viewport: '390x844',
        sheetClose: closed.reading,
        rowDelete: deleted.reading,
        homeResort: sorted.reading,
      },
      null,
      2,
    )}\n`,
  );

  expect(closed.reading.p95Ms).toBeLessThanOrEqual(FRAME_BUDGET_MS);
  expect(deleted.reading.p95Ms).toBeLessThanOrEqual(FRAME_BUDGET_MS);
  expect(sorted.reading.p95Ms).toBeLessThanOrEqual(FRAME_BUDGET_MS);
  expect(stable, "the re-sort changed a row's layout position during its window").toBe(true);
});
