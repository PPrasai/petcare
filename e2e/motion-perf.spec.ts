import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { expect, test } from './support/test';
import type { Page } from './support/test';
import { addPet, addReminder, signUp, waitSynced } from './support/app';
import { startSession } from './support/matrix';
import { pane, waitForNeighbours } from './support/profile';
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
/** `packages/domain/src/constants.ts` SYNC_DEBOUNCE_MS: a write syncs this long after it. */
const SYNC_DEBOUNCE_MS = 2000;
const EVIDENCE = process.env.PR4_PERF_OUT ?? '.aeom/evidence/pr4-perf-m4.json';

// ---- M3-6 (sprint 09t, slice M3: the swipe windows; AC-238, QA-80, WAVES section 9 S-42, S-43, S-45) ----
//
// Window (a), the gesture, from `pointerdown` to `pointerup`: no long task over 50 ms (`longtask` and
// `long-animation-frame`) and at most one layout (the skeleton insert), from a `devtools.timeline` trace; the
// layouts counted are the `Layout` events between a `performance.mark` before the first input and one after the
// last, with no attribution (S-45). Window (b), after the commit: an init-script `MutationObserver` marks when
// `aria-selected` changes; the frame intervals run from the `requestAnimationFrame` times after that mark until
// `settleAnimations` returns, and their 95th percentile is at most 25 ms (S-43: a CI reading above it is a
// Discovery, never a wider bound). The settle itself, the slide the user sees, is gated too (REVIEW_PR74_PR4
// F-07): from `pointerup` to the `transitionend` of the pane's settle, at least `MIN_SETTLE_INTERVALS` frame
// intervals, so a window that holds a frame or two cannot pass for it. The commit's own task is a reading, not gated. The finger is a run of
// synthetic touch `PointerEvent`s with time stamps the spec sets (24 moves 16 ms apart, S-42).
// A forced run (PETCARE_NEIGHBOURS_NOW) never overwrites the default run's reading.
const EVIDENCE_M3 =
  process.env.PR4_PERF_M3_OUT ??
  (process.env.PETCARE_NEIGHBOURS_NOW
    ? '.aeom/evidence/pr4-perf-m3-forced.json'
    : '.aeom/evidence/pr4-perf-m3.json');
const LONG_TASK_MS = 50;
const MOVES = 24;
const MOVE_MS = 16;
/** The settle runs `--dur-3` x the share of the width left (about 0.6 x 240 ms): well over six frames at 60 Hz. */
const MIN_SETTLE_INTERVALS = 6;

interface M3Recorder {
  longtasks: { start: number; duration: number }[];
  loaf: { start: number; duration: number }[];
  times: number[];
  selIdx: number;
  selAt: number;
  upAt: number;
  endIdx: number;
  endAt: number;
  armed: boolean;
  on: boolean;
  flush: () => void;
  start: () => void;
}
type M3Window = Window & { __m3?: M3Recorder; __m3Target?: Element };

/** Init script: observers for long tasks and long animation frames, the `aria-selected` mark and the frame recorder. */
function m3Recorder() {
  const rec: M3Recorder = {
    longtasks: [],
    loaf: [],
    times: [],
    selIdx: -1,
    selAt: 0,
    upAt: 0,
    endIdx: -1,
    endAt: 0,
    armed: false,
    on: false,
    flush: () => undefined,
    start: () => undefined,
  };
  (window as M3Window).__m3 = rec;
  const observers: PerformanceObserver[] = [];
  const watchType = (type: string, into: { start: number; duration: number }[]) => {
    try {
      const observer = new PerformanceObserver((list) => {
        for (const e of list.getEntries()) into.push({ start: e.startTime, duration: e.duration });
      });
      observer.observe({ type });
      observers.push(observer);
    } catch {
      // The entry type is not supported here; the reading is then empty and the spec says so.
    }
  };
  watchType('longtask', rec.longtasks);
  watchType('long-animation-frame', rec.loaf);
  rec.flush = () => {
    for (const observer of observers)
      for (const e of observer.takeRecords()) {
        const into = e.entryType === 'longtask' ? rec.longtasks : rec.loaf;
        into.push({ start: e.startTime, duration: e.duration });
      }
  };
  const loop = () => {
    if (!rec.on) return;
    rec.times.push(performance.now());
    requestAnimationFrame(loop);
  };
  rec.start = () => {
    rec.on = true;
    rec.upAt = performance.now();
    requestAnimationFrame(loop);
  };
  // The end of the pane's settle: the `transitionend` of its transform, after the up.
  document.addEventListener(
    'transitionend',
    (e) => {
      const el = e.target as Element;
      if (!rec.armed || rec.endIdx >= 0 || e.propertyName !== 'transform') return;
      if (el.getAttribute('role') !== 'tabpanel') return;
      rec.endIdx = rec.times.length;
      rec.endAt = performance.now();
    },
    true,
  );
  new MutationObserver((records) => {
    if (!rec.armed || rec.selIdx >= 0) return;
    for (const r of records) {
      const el = r.target as Element;
      if (el.getAttribute('role') === 'tab' && el.getAttribute('aria-selected') === 'true') {
        rec.selIdx = rec.times.length;
        rec.selAt = performance.now();
        return;
      }
    }
  }).observe(document, { subtree: true, attributes: true, attributeFilter: ['aria-selected'] });
}

/** One synthetic touch `PointerEvent` with the spec's time stamp. `mark` is a `performance.mark` name. */
const touchEvent = (
  page: Page,
  a: {
    type: 'pointerdown' | 'pointermove' | 'pointerup';
    x: number;
    y: number;
    t: number;
    mark?: string;
    arm?: boolean;
  },
) =>
  page.evaluate((a) => {
    const w = window as M3Window;
    if (a.type === 'pointerdown') {
      const hit = document.elementFromPoint(a.x, a.y);
      if (!hit) throw new Error(`nothing under the finger at ${a.x},${a.y}`);
      w.__m3Target = hit;
    }
    if (a.arm && w.__m3) {
      w.__m3.armed = true;
      w.__m3.start();
    }
    if (a.mark && a.type === 'pointerdown') performance.mark(a.mark);
    const event = new PointerEvent(a.type, {
      bubbles: true,
      cancelable: true,
      composed: true,
      pointerId: 1,
      isPrimary: true,
      pointerType: 'touch',
      clientX: a.x,
      clientY: a.y,
      button: a.type === 'pointermove' ? -1 : 0,
      buttons: a.type === 'pointerup' ? 0 : 1,
    });
    Object.defineProperty(event, 'timeStamp', { value: a.t });
    w.__m3Target?.dispatchEvent(event);
    if (a.mark && a.type === 'pointerup') performance.mark(a.mark);
  }, a);

interface TraceEvent {
  name: string;
  ph: string;
  ts: number;
  pid: number;
  tid: number;
}

test('M3-6: the swipe stays within the frame budget', async ({ page, browser, browserName }) => {
  test.skip(browserName !== 'chromium', 'QA-80 reads Chromium (CDP CPU throttle and trace)');
  await page.addInitScript(m3Recorder);
  await startSession(page, 'demo');
  await page.getByTestId('pet-row').first().click();
  const tab = (name: string) => page.getByRole('tab', { name, exact: true });
  // Each lazy pane in once, so no placeholder stands in the pane and the swipe is the only work.
  for (const name of ['Care', 'Health']) {
    await tab(name).click();
    await expect(tab(name)).toHaveAttribute('aria-selected', 'true');
    await expect(page.locator('[role="tabpanel"] [aria-busy="true"]')).toHaveCount(0);
  }
  await settleAnimations(page);
  // The neighbours of Health are exactly Overview and Care before the trace, so no idle render is left in it
  // (R-SW-07). Their own render times are read from the `neighbour:<tab>` measures below, not gated.
  await waitForNeighbours(page, ['overview', 'care']);

  const box = await pane(page).boundingBox();
  if (!box) throw new Error('the tab panel has no box');
  const x0 = 340;
  const y = await page.evaluate((x) => {
    const panel = document.querySelector<HTMLElement>('[role="tabpanel"]');
    if (!panel) throw new Error('no tab panel');
    const ignored =
      'dialog, [popover], input, textarea, select, [contenteditable], .copyable, [data-noswipe]';
    for (
      let yy = Math.max(panel.getBoundingClientRect().top + 40, 120);
      yy < innerHeight - 80;
      yy += 12
    ) {
      const hit = document.elementFromPoint(x, yy);
      if (!hit || !panel.contains(hit) || hit.closest(ignored)) continue;
      let sideways = false;
      for (let el: Element | null = hit; el && el !== panel; el = el.parentElement)
        if (el.scrollWidth > el.clientWidth) sideways = true;
      if (!sideways) return yy;
    }
    throw new Error('no free start point');
  }, x0);

  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
  await browser.startTracing(page, { categories: ['devtools.timeline', 'blink.user_timing'] });

  // Health -> Care: 24 moves 16 ms apart, to 40 % of the pane's width, then the up.
  let t = 5000;
  await touchEvent(page, { type: 'pointerdown', x: x0, y, t, mark: 'm3-a-start' });
  for (let i = 1; i <= MOVES; i++) {
    t += MOVE_MS;
    await touchEvent(page, { type: 'pointermove', x: x0 - (box.width * 0.4 * i) / MOVES, y, t });
  }
  await touchEvent(page, {
    type: 'pointerup',
    x: x0 - box.width * 0.4,
    y,
    t,
    mark: 'm3-a-end',
    arm: true,
  });
  await expect(tab('Care')).toHaveAttribute('aria-selected', 'true');
  await settleAnimations(page);
  const read = await page.evaluate(() => {
    const rec = (window as M3Window).__m3;
    if (!rec) throw new Error('the recorder is missing');
    rec.on = false;
    rec.flush();
    const mark = (name: string) => performance.getEntriesByName(name)[0]?.startTime ?? -1;
    return {
      aStart: mark('m3-a-start'),
      aEnd: mark('m3-a-end'),
      longtasks: rec.longtasks,
      loaf: rec.loaf,
      times: rec.times,
      selIdx: rec.selIdx,
      selAt: rec.selAt,
      upAt: rec.upAt,
      endIdx: rec.endIdx,
      endAt: rec.endAt,
      neighbourMeasures: performance
        .getEntriesByType('measure')
        .filter((m) => m.name.startsWith('neighbour:'))
        .map((m) => ({ name: m.name, startMs: m.startTime, durationMs: m.duration })),
    };
  });
  const trace = JSON.parse((await browser.stopTracing()).toString()) as
    { traceEvents: TraceEvent[] } | TraceEvent[];
  const events = Array.isArray(trace) ? trace : trace.traceEvents;
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: 1 });

  // Window (a): long tasks, long animation frames, layouts.
  expect(read.aStart, 'the gesture start mark').toBeGreaterThanOrEqual(0);
  expect(read.aEnd, 'the gesture end mark').toBeGreaterThan(read.aStart);
  const inGesture = (e: { start: number; duration: number }) =>
    e.start < read.aEnd && e.start + e.duration > read.aStart;
  const gestureTasks = read.longtasks.filter(inGesture);
  const gestureFrames = read.loaf.filter(inGesture);
  const startMark = events.find((e) => e.name === 'm3-a-start');
  const endMark = events.find((e) => e.name === 'm3-a-end');
  expect(startMark && endMark, 'the trace holds both user-timing marks').toBeTruthy();
  const layouts = events.filter(
    (e) =>
      e.name === 'Layout' &&
      e.ph === 'X' &&
      e.pid === startMark?.pid &&
      e.tid === startMark?.tid &&
      e.ts >= (startMark?.ts ?? Infinity) &&
      e.ts <= (endMark?.ts ?? -Infinity),
  ).length;

  // Window (b), the slide: from the up (the recorder's `upAt` is read just before the up is dispatched, so the
  // handler's own work is in the first interval) to the `transitionend` of the pane's settle.
  expect(read.endIdx, "the pane's settle `transitionend` was seen after the up").toBeGreaterThan(0);
  const slideSpan = [read.upAt, ...read.times.slice(0, read.endIdx)];
  const slideIntervals = slideSpan.slice(1).map((v, i) => v - (slideSpan[i] ?? v));
  expect(
    slideIntervals.length,
    'the settle window held too few frame intervals to be the slide',
  ).toBeGreaterThanOrEqual(MIN_SETTLE_INTERVALS);

  // Window (b), the commit: frame intervals from the first frame after the commit's mark until the settle returned.
  expect(read.selIdx, 'aria-selected changed after the up').toBeGreaterThanOrEqual(0);
  const settleTimes = read.times.slice(read.selIdx);
  const intervals = settleTimes.slice(1).map((v, i) => v - (settleTimes[i] ?? v));
  expect(intervals.length, 'the settle window held too few frames to read').toBeGreaterThan(0);
  const p95 = (values: number[]): number => {
    const sorted = [...values].sort((a, b) => a - b);
    return sorted[Math.max(0, Math.ceil(sorted.length * 0.95) - 1)] ?? 0;
  };

  const reading = {
    slice: 'M3',
    qa: 'QA-80',
    budgetMs: FRAME_BUDGET_MS,
    cpuThrottle: 4,
    viewport: '390x844',
    gesture: {
      moves: MOVES,
      moveMs: MOVE_MS,
      longTasks: gestureTasks.length,
      longAnimationFrames: gestureFrames.length,
      longestTaskMs: Math.max(0, ...gestureTasks.map((e) => e.duration)),
      layouts,
    },
    slide: {
      frames: slideSpan.length,
      intervals: slideIntervals.length,
      p95Ms: p95(slideIntervals),
      maxMs: Math.max(0, ...slideIntervals),
      windowMs: read.endAt - read.upAt,
    },
    settle: {
      frames: settleTimes.length,
      p95Ms: p95(intervals),
      maxMs: Math.max(0, ...intervals),
    },
    commit: { upToSelectedMs: read.selAt - read.upAt },
    // One reading per neighbour render (`performance.measure('neighbour:<tab>')`): recorded, never gated.
    neighbourMeasures: read.neighbourMeasures,
  };
  await mkdir(path.dirname(EVIDENCE_M3), { recursive: true });
  const m3 = `${JSON.stringify(reading, null, 2)}\n`;
  await writeFile(EVIDENCE_M3, m3);
  // The same reading in the report, so a CI run shows the numbers (the evidence file stays on the runner).
  await test.info().attach('m3-6-reading', { body: m3, contentType: 'application/json' });

  expect(gestureTasks.length, `a long task over ${LONG_TASK_MS} ms in the gesture`).toBe(0);
  expect(gestureFrames.length, 'a long animation frame in the gesture').toBe(0);
  expect(
    layouts,
    'more than one layout in the gesture (the neighbour is shown by transform alone)',
  ).toBeLessThanOrEqual(1);
  expect(
    reading.slide.p95Ms,
    'p95 frame interval, pointerup to the end of the settle',
  ).toBeLessThanOrEqual(FRAME_BUDGET_MS);
  expect(reading.settle.p95Ms, 'p95 frame interval, commit to settled').toBeLessThanOrEqual(
    FRAME_BUDGET_MS,
  );
});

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
  // The commit renders some time after the tap (a write, then the render, slower under the CPU throttle): wait
  // for the proof that it did (the recorder's mark), on the real frame clock, then for the animations it started.
  await page.evaluate(
    () =>
      new Promise<void>((resolve) => {
        const look = () => (window.__fr.startIdx >= 0 ? resolve() : window.__realRaf(look));
        look();
      }),
  );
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
    // The open sheet only: the one saved a moment ago may still be leaving, inert and hidden (5.12.2).
    await page
      .getByRole('dialog', { name: 'Add vaccination' })
      .getByLabel('Vaccine', { exact: true })
      .fill(name);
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
  // The installed clock keeps flowing in real time. Read before the tap, so the hold measured from here
  // ends no earlier than the app's own Undo timer.
  const tappedAt = await page.evaluate(() => Date.now());
  await rows(page).filter({ hasText: 'Momo' }).getByTestId('task-check').tap();
  // The tick syncs SYNC_DEBOUNCE_MS after it, so for a user the push, the pull and the queries they
  // refresh are over 3 s before the hold ends. One 5 s jump would fire that sync in the same instant as
  // the dismiss and measure its database and network work as the re-sort's (DEF-076). So the clock
  // goes to the sync first, and the window opens only after the whole run has ended.
  await page.clock.runFor(SYNC_DEBOUNCE_MS + 100);
  // The push landed (outbox and pill at 0); the run then pulls with `syncing` still on, so "Online"
  // after it is the run's end, invalidations included.
  await waitSynced(page);
  await expect(page.getByTestId('connectivity').first()).toHaveText('Online');
  await expect(page.locator('.toast:not(.leaving)')).toContainText('Done:');
  await expect(rows(page).first()).toContainText('Momo');
  await settleAnimations(page);
  // The waits above took real time, and the page clock moved with it: what is left of the hold is read,
  // so the window always holds the dismiss and the re-sort.
  const holdLeft = TOAST_MS - ((await page.evaluate(() => Date.now())) - tappedAt);
  expect(holdLeft, 'the Undo hold was still running when the window opened').toBeGreaterThan(0);
  const sorted = await measure(page, 'resort', ['Momo', 'Biralo'], async () => {
    // The rest of the hold: TOAST_MS in all since the tap.
    await page.clock.runFor(holdLeft);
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

  const evidence = `${JSON.stringify(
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
  )}\n`;
  await mkdir(path.dirname(EVIDENCE), { recursive: true });
  await writeFile(EVIDENCE, evidence);
  // The same reading in the report, so a CI run shows the numbers (the evidence file stays on the runner).
  await test.info().attach('m4-3-reading', { body: evidence, contentType: 'application/json' });

  expect(closed.reading.p95Ms).toBeLessThanOrEqual(FRAME_BUDGET_MS);
  expect(deleted.reading.p95Ms).toBeLessThanOrEqual(FRAME_BUDGET_MS);
  expect(sorted.reading.p95Ms).toBeLessThanOrEqual(FRAME_BUDGET_MS);
  expect(stable, "the re-sort changed a row's layout position during its window").toBe(true);
});
