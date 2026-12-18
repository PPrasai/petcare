import AxeBuilder from '@axe-core/playwright';
import { expect, test } from './support/test';
import type { CDPSession, Locator, Page } from './support/test';
import { appBaseURL } from './support/base-url';
import { startSession } from './support/matrix';
import { settleAnimations } from './support/motion';
import { neighbour, neighbourTabs, pane, waitForNeighbours } from './support/profile';

// QA-78, SPEC-petcare-003 §5.12.3 M3-2, M3-3, M3-4, M3-8 and M3-9 (AC-234, AC-235, AC-236, AC-272 to AC-275), UQ-22,
// UQ-10, UQ-11, Q1, Q2. Rule NB-E2E: a locator for profile content is chained from `pane(page)`, so a hidden
// neighbour copy never matches. Each drag starts once the selected tab's neighbours exist (`waitForNeighbours`).
// The finger is real touch input on Chromium: CDP `Input.dispatchTouchEvent`, so the browser makes the pointer
// events, takes `touch-action: pan-y` into account and keeps a second finger (IF-111). On WebKit, which has no
// CDP touch, it is a series of synthetic `PointerEvent`s (WAVES §9 S-36, S-42). Either way each event has a
// time stamp the spec sets (CDP `timestamp`, or the event's own), so the speed of a drag is the spec's, never
// the clock's (WAVES §1.14). Mid-drag reads happen between moves, before the up.
test.use({
  reducedMotion: 'no-preference',
  viewport: { width: 390, height: 844 },
  hasTouch: true,
});

type Point = { x: number; y: number };
type FingerWindow = Window & { __fingers?: Map<number, Element> };

/** Where a drag may start: not in anything SPEC §5.12.3 "Start is ignored" lists, and no sideways scroller above it. */
const IGNORED =
  'dialog, [popover], input, textarea, select, [contenteditable], .copyable, [data-noswipe]';

/**
 * One or two fingers. On Chromium: CDP touch (every call sends the whole set of points that are down, with
 * the spec's `timestamp`); elsewhere: synthetic touch `PointerEvent`s with a `timeStamp` of the spec's own.
 */
class Finger {
  private t: number;
  private readonly real: boolean;
  private session: CDPSession | null = null;
  private readonly down_ = new Map<number, Point>();
  constructor(private readonly page: Page) {
    this.real = page.context().browser()?.browserType().name() === 'chromium';
    this.t = this.real ? Date.now() : 5000;
  }

  private async cdp(
    type: 'touchStart' | 'touchMove' | 'touchEnd',
    dt: number,
    id: number,
    point: Point,
  ) {
    this.t += dt;
    this.session ??= await this.page.context().newCDPSession(this.page);
    if (type === 'touchEnd') this.down_.delete(id);
    else this.down_.set(id, point);
    await this.session.send('Input.dispatchTouchEvent', {
      type,
      touchPoints: [...this.down_].map(([pid, p]) => ({ x: p.x, y: p.y, id: pid })),
      timestamp: this.t / 1000,
    });
  }

  private fire(type: string, point: Point, dt: number, id: number) {
    this.t += dt;
    return this.page.evaluate(
      ({ type, point, t, id }) => {
        const fingers = ((window as FingerWindow).__fingers ??= new Map());
        if (type === 'pointerdown') {
          const hit = document.elementFromPoint(point.x, point.y);
          if (!hit) throw new Error(`nothing under the finger at ${point.x},${point.y}`);
          fingers.set(id, hit);
        }
        const target = fingers.get(id);
        if (!target) throw new Error(`pointer ${id} is not down`);
        const event = new PointerEvent(type, {
          bubbles: true,
          cancelable: true,
          composed: true,
          pointerId: id,
          isPrimary: id === 1,
          pointerType: 'touch',
          clientX: point.x,
          clientY: point.y,
          button: type === 'pointermove' ? -1 : 0,
          buttons: type === 'pointerup' ? 0 : 1,
          width: 1,
          height: 1,
        });
        Object.defineProperty(event, 'timeStamp', { value: t });
        target.dispatchEvent(event);
        if (type === 'pointerup') fingers.delete(id);
      },
      { type, point, t: this.t, id },
    );
  }

  down(point: Point, id = 1) {
    return this.real
      ? this.cdp('touchStart', 0, id, point)
      : this.fire('pointerdown', point, 0, id);
  }
  move(point: Point, dt: number, id = 1) {
    return this.real
      ? this.cdp('touchMove', dt, id, point)
      : this.fire('pointermove', point, dt, id);
  }
  up(point: Point, dt = 0, id = 1) {
    return this.real ? this.cdp('touchEnd', dt, id, point) : this.fire('pointerup', point, dt, id);
  }
  /** Time passes for the events that follow, with no event (a finger held still). */
  hold(ms: number) {
    this.t += ms;
  }
  /** A straight run to `to` in `steps` moves, each `stepMs` after the last. */
  async drag(from: Point, to: Point, steps: number, stepMs: number, id = 1) {
    for (let i = 1; i <= steps; i++) {
      await this.move(
        { x: from.x + ((to.x - from.x) * i) / steps, y: from.y + ((to.y - from.y) * i) / steps },
        stepMs,
        id,
      );
    }
  }
}

/** Two animation frames: the follow runs once per frame, so a read after it sees the move (a frame, not a delay). */
const frame = (page: Page) =>
  page.evaluate(
    () => new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => r()))),
  );

/** The page has taken what the gesture asked: a frame to start any settle, then every finite animation ended. */
async function settled(page: Page) {
  await frame(page);
  await settleAnimations(page);
  await frame(page);
}

const tab = (page: Page, name: string) => page.getByRole('tab', { name, exact: true });
const ghosts = (page: Page) => page.locator('.tabpane.ghost');
const selected = (page: Page, name: string) =>
  expect(tab(page, name)).toHaveAttribute('aria-selected', 'true');

type Marked = Element & { __marker?: boolean };

/**
 * Reads the pane while a finger is down. The neighbour that leads (`lead`, by `data-tab`) is read by name, never
 * as the pane's next sibling; `visible` lists every neighbour whose computed `visibility` is `visible`.
 */
const midDrag = (page: Page, lead = 'care') =>
  page.evaluate((lead) => {
    const pane = document.querySelector<HTMLElement>('[role="tabpanel"]');
    if (!pane) throw new Error('no tab panel');
    const before = pane.previousElementSibling;
    const root = document.documentElement;
    const visible = [...document.querySelectorAll<HTMLElement>('.tabpane.neighbour')]
      .filter((el) => getComputedStyle(el).visibility === 'visible')
      .map((el) => el.dataset.tab ?? '');
    const lead_ = document.querySelector<HTMLElement>(`.tabpane.neighbour[data-tab="${lead}"]`);
    const heading = lead_?.querySelector('h1, h2, h3, h4, [role="heading"]')?.textContent?.trim();
    return {
      transform: getComputedStyle(pane).transform,
      ghosts: document.querySelectorAll('.tabpane.ghost').length,
      visible,
      lead: lead_
        ? {
            visibility: getComputedStyle(lead_).visibility,
            inlineTransform: lead_.style.transform,
            afterPane: !!(pane.compareDocumentPosition(lead_) & Node.DOCUMENT_POSITION_FOLLOWING),
            heading: heading ?? '',
            inert: lead_.hasAttribute('inert'),
            ariaHidden: lead_.getAttribute('aria-hidden') === 'true',
          }
        : null,
      beforeIsTabs:
        !!before &&
        (before.matches('[role="tablist"]') || !!before.querySelector('[role="tablist"]')),
      overflow: root.scrollWidth - root.clientWidth,
    };
  }, lead);

/** "The drag is live": a neighbour is shown, or the skeleton stands in for one (SPEC-petcare-003 §5.12.3 Tests). */
const isLive = (mid: { visible: string[]; ghosts: number }) =>
  mid.visible.length > 0 || mid.ghosts > 0;

/**
 * Before a drag: marks the neighbour (a property, so no attribute changes) and watches it and its subtree. The
 * watch lists every `childList` change and every attribute change other than the neighbour's own `style`.
 */
async function watchNeighbour(page: Page, tab: string) {
  await neighbour(page, tab).evaluate((el) => {
    (el as Marked).__marker = true;
    const bad: string[] = [];
    const note = (records: MutationRecord[]) => {
      for (const r of records) {
        if (r.type === 'childList') bad.push(`childList on <${(r.target as Element).tagName}>`);
        else if (!(r.target === el && r.attributeName === 'style'))
          bad.push(`attribute ${r.attributeName ?? '?'} on <${(r.target as Element).tagName}>`);
      }
    };
    const observer = new MutationObserver(note);
    observer.observe(el, { subtree: true, childList: true, attributes: true });
    (window as WatchWindow).__nbWatch = () => {
      note(observer.takeRecords());
      observer.disconnect();
      return bad;
    };
  });
}

type WatchWindow = Window & { __nbWatch?: () => string[] };

/** The changes the watch saw from its start to now; called just before the up. */
const stopWatch = (page: Page) =>
  page.evaluate(() => (window as WatchWindow).__nbWatch?.() ?? ['no watch was set']);

/** The pane carries the marker the neighbour had before the drag: the same element was promoted. */
const paneIsMarked = (page: Page) => pane(page).evaluate((el) => (el as Marked).__marker === true);

/** A tab tap, then the neighbours of `name` exist (the drags after a tap start from here). */
async function toTab(page: Page, name: string, neighbours: readonly string[]) {
  await tab(page, name).click();
  await selected(page, name);
  await settled(page);
  await waitForNeighbours(page, neighbours);
}

/** The pane's inline transform, which the settle must leave empty. */
const inlineTransform = (page: Page) =>
  pane(page).evaluate((el) => (el as HTMLElement).style.transform);

/**
 * After a gesture is over: the page has taken what it asked (a frame to start the settle, then every finite
 * animation ended, the settle's own `transitionend` among them), no skeleton is left and the pane is not
 * offset. `cleanup()` removes the skeleton and clears the inline transform in one call, so the skeleton
 * being gone is the proof; the transform is read once, never polled.
 */
async function atRest(page: Page, what: string) {
  await settled(page);
  await expect(ghosts(page), `${what}: no .ghost is left`).toHaveCount(0);
  expect(await inlineTransform(page), `${what}: inline transform`).toBe('');
  expect(await shownPanes(page), `${what}: no neighbour is shown or offset`).toEqual([]);
}

/** Every `.tabpane.neighbour` that is visible or carries an inline transform. */
const shownPanes = (page: Page) =>
  page.evaluate(() =>
    [...document.querySelectorAll<HTMLElement>('.tabpane.neighbour')]
      .filter((el) => getComputedStyle(el).visibility !== 'hidden' || el.style.transform !== '')
      .map((el) => el.dataset.tab ?? ''),
  );

type ProbeWindow = Window & {
  __touch?: {
    type: string;
    trusted: boolean;
    pointerType: string;
    stamp: number;
    captured: boolean;
  }[];
};

/** Init script: what the page's own pointer events were (real input is trusted, touch, and captured). */
function touchProbe() {
  const log: NonNullable<ProbeWindow['__touch']> = [];
  (window as ProbeWindow).__touch = log;
  for (const type of ['pointermove', 'pointerup'] as const) {
    document.addEventListener(
      type,
      (e) =>
        log.push({
          type,
          trusted: e.isTrusted,
          pointerType: e.pointerType,
          stamp: e.timeStamp,
          captured:
            document.querySelector('[role="tabpanel"]')?.hasPointerCapture(e.pointerId) ?? false,
        }),
      true,
    );
  }
}

/** The demo pet's profile on Health, with the lazy panes in, so no placeholder shifts a drag. */
async function openDemoHealth(page: Page) {
  await startSession(page, 'demo');
  await page.getByTestId('pet-row').first().click();
  await expect(page.getByRole('tablist')).toBeVisible();
  for (const name of ['Care', 'Health']) {
    await tab(page, name).click();
    await selected(page, name);
    await expect(page.locator('[role="tabpanel"] [aria-busy="true"]')).toHaveCount(0);
  }
  await settleAnimations(page);
  await waitForNeighbours(page, ['overview', 'care']);
}

/** A y inside the pane where a drag may start at `x`: nothing ignored under it, no sideways scroller above it. */
const freeY = (page: Page, x: number) =>
  page.evaluate(
    ({ x, ignored }) => {
      const pane = document.querySelector<HTMLElement>('[role="tabpanel"]');
      if (!pane) throw new Error('no tab panel');
      const top = Math.max(pane.getBoundingClientRect().top + 40, 120);
      for (let y = top; y < window.innerHeight - 80; y += 12) {
        const hit = document.elementFromPoint(x, y);
        if (!hit || !pane.contains(hit) || hit.closest(ignored)) continue;
        let sideways = false;
        for (let el: Element | null = hit; el && el !== pane; el = el.parentElement) {
          if (el.scrollWidth > el.clientWidth) sideways = true;
        }
        if (!sideways) return y;
      }
      throw new Error(`no free start point at x=${x}`);
    },
    { x, ignored: IGNORED },
  );

async function paneWidth(page: Page) {
  const box = await pane(page).boundingBox();
  if (!box) throw new Error('the tab panel has no box');
  return box.width;
}

const START_LEFT = 340; // a left drag starts on the right, clear of the 24 px edge
const START_RIGHT = 50;

test("M3-2: the pane follows the finger, shows the next tab's real content, and commits past a third or on a fling", async ({
  page,
  browserName,
}) => {
  await page.addInitScript(touchProbe);
  await openDemoHealth(page);
  const width = await paneWidth(page);
  const y = await freeY(page, START_LEFT);
  const from = { x: START_LEFT, y };
  const at = (fraction: number): Point => ({ x: START_LEFT - width * fraction, y });
  const finger = new Finger(page);

  // 1. A drag to 40 %: the pane follows, the Care neighbour shows its real content beside it, the page does not
  // widen and nothing in the neighbour is rendered by React; release commits and promotes that same element.
  await page.evaluate(() => ((window as ProbeWindow).__touch ?? []).splice(0));
  await watchNeighbour(page, 'care');
  await finger.down(from);
  await finger.drag(from, at(0.4), 6, 16);
  await frame(page);
  const mid = await midDrag(page, 'care');
  expect(mid.transform, 'the pane follows the finger').not.toBe('none');
  expect(mid.ghosts, 'no skeleton: the real neighbour is shown').toBe(0);
  expect(mid.visible, 'the Care neighbour is the one shown').toEqual(['care']);
  expect(mid.lead?.visibility, 'the Care neighbour is visible').toBe('visible');
  expect(mid.lead?.afterPane, 'the Care neighbour comes after the pane').toBe(true);
  expect(mid.lead?.heading, "the Care tab's first heading is in it").not.toBe('');
  expect(mid.lead?.inert, 'the neighbour is inert').toBe(true);
  expect(mid.lead?.ariaHidden, 'the neighbour is aria-hidden').toBe(true);
  expect(mid.beforeIsTabs, "the pane's previousElementSibling is still the tab bar").toBe(true);
  expect(mid.overflow, 'no sideways overflow mid-drag').toBeLessThanOrEqual(0);
  expect(
    await stopWatch(page),
    'nothing in the neighbour changed from the first move to the up',
  ).toEqual([]);
  await finger.up(at(0.4));
  await selected(page, 'Care');
  await atRest(page, '40 %');
  expect(await paneIsMarked(page), 'the selected pane is the element that was the neighbour').toBe(
    true,
  );
  expect(
    await pane(page).evaluate((el) =>
      el.querySelector('h1, h2, h3, h4, [role="heading"]')?.textContent?.trim(),
    ),
    'the promoted pane holds the content the neighbour showed',
  ).toBe('Today');
  if (browserName === 'chromium') {
    // The input was the browser's: trusted touch events, and the lock's `setPointerCapture` took.
    const log = await page.evaluate(() => (window as ProbeWindow).__touch ?? []);
    const moves = log.filter((e) => e.type === 'pointermove');
    expect(moves.length, 'the browser delivered the moves').toBeGreaterThanOrEqual(6);
    expect(
      log.every((e) => e.trusted && e.pointerType === 'touch'),
      'every pointer event is trusted touch input',
    ).toBe(true);
    expect(moves.at(-1)?.captured, 'the pane holds the pointer capture after the lock').toBe(true);
    expect(log.at(-1)?.type, 'the gesture ends with a pointerup').toBe('pointerup');
  }
  await settled(page);

  // 2. To 40 % and back to 10 %: it settles back and keeps Health.
  await toTab(page, 'Health', ['overview', 'care']);
  await finger.down(from);
  await finger.drag(from, at(0.4), 6, 16);
  await finger.drag(at(0.4), at(0.1), 4, 16);
  await frame(page);
  expect(isLive(await midDrag(page)), 'the drag is live at 10 %').toBe(true);
  await finger.up(at(0.1));
  await atRest(page, 'back to 10 %');
  await settled(page);
  await selected(page, 'Health');

  // 3. A fling: 30 % in 3 moves 16 ms apart commits.
  await waitForNeighbours(page, ['overview', 'care']);
  await finger.down(from);
  await finger.drag(from, at(0.3), 3, 16);
  await finger.up(at(0.3));
  await selected(page, 'Care');
  await atRest(page, 'fling');
  await settled(page);

  // 4. A slow 30 %: 12 moves 100 ms apart does not.
  await toTab(page, 'Health', ['overview', 'care']);
  await finger.down(from);
  await finger.drag(from, at(0.3), 12, 100);
  await frame(page);
  expect(isLive(await midDrag(page)), 'the slow drag is live').toBe(true);
  await finger.up(at(0.3));
  await atRest(page, 'slow 30 %');
  await settled(page);
  await selected(page, 'Health');
});

/** Nothing started and nothing changed: after one more frame and the animations, the pane is at rest on `name`. */
async function nothingHappened(page: Page, name: string, what: string) {
  await settled(page);
  await expect(ghosts(page), `${what}: no skeleton`).toHaveCount(0);
  expect(await inlineTransform(page), `${what}: the pane did not move`).toBe('');
  await selected(page, name);
}

test('M3-3: no tab change for scrollers, fields, dialogs, edges, two fingers or a long press', async ({
  page,
}) => {
  await openDemoHealth(page);
  const width = await paneWidth(page);
  const y = await freeY(page, START_LEFT);
  const finger = new Finger(page);
  const leftFrom = (x: number, yy = y): [Point, Point] => [
    { x, y: yy },
    { x: x - width * 0.4, y: yy },
  ];

  // A drag that starts in the measurements table (`.tscroll`, which scrolls sideways). The demo pet may
  // have no measurement: then one is added first, so the history exists.
  const meas = pane(page).locator("[data-area='meas']");
  const history = meas.locator('summary').filter({ hasText: 'All measurements' });
  await expect(history.or(meas.getByText('No measurements yet.'))).toBeVisible();
  if ((await history.count()) === 0) {
    await meas.getByRole('button', { name: 'Add a measurement' }).click();
    await page.getByLabel(/^Value/).fill('12.5');
    await page.getByRole('button', { name: 'Add measurement' }).click();
    await expect(history).toBeVisible();
  }
  if (!(await history.evaluate((el) => el.parentElement?.hasAttribute('open')))) {
    await history.click();
  }
  const scroller = pane(page).locator('.tscroll').first();
  await scroller.scrollIntoViewIfNeeded();
  await settled(page);
  expect(
    await scroller.evaluate((el) => el.scrollWidth > el.clientWidth),
    'the history table scrolls sideways at 390 px (the precondition of the .tscroll rule)',
  ).toBe(true);
  const sbox = await scroller.boundingBox();
  if (!sbox) throw new Error('the measurements table has no box');
  {
    const [from, to] = leftFrom(sbox.x + sbox.width / 2, sbox.y + Math.min(40, sbox.height / 2));
    await finger.down(from);
    await finger.drag(from, to, 6, 16);
    await finger.up(to);
    await nothingHappened(page, 'Health', 'a drag in .tscroll');
  }
  await page.evaluate(() => window.scrollTo(0, 0));
  await settled(page);

  // An input in the pane.
  const probe = pane(page).evaluate((el) => {
    const input = document.createElement('input');
    input.setAttribute('aria-label', 'swipe probe');
    input.style.cssText =
      'display:block;box-sizing:border-box;width:60%;height:44px;margin-left:auto';
    el.prepend(input);
  });
  await probe;
  const field = pane(page).getByLabel('swipe probe');
  await field.scrollIntoViewIfNeeded();
  const fbox = await field.boundingBox();
  if (!fbox) throw new Error('the probe field has no box');
  {
    const [from, to] = leftFrom(fbox.x + fbox.width / 2, fbox.y + fbox.height / 2);
    await finger.down(from);
    await finger.drag(from, to, 6, 16);
    await finger.up(to);
    await nothingHappened(page, 'Health', 'a drag in an input');
  }
  await field.evaluate((el) => el.remove());
  await page.evaluate(() => window.scrollTo(0, 0));
  await settled(page);

  // A dialog is open: a drag in it and a drag on the page behind it.
  await page.getByRole('button', { name: 'Add a vaccination' }).click();
  const dialog = page.locator('dialog[open]');
  await expect(dialog).toBeVisible();
  await settleAnimations(page);
  const dbox = await dialog.boundingBox();
  if (!dbox) throw new Error('the dialog has no box');
  {
    const [from, to] = leftFrom(dbox.x + dbox.width * 0.85, dbox.y + Math.min(80, dbox.height / 2));
    await finger.down(from);
    await finger.drag(from, to, 6, 16);
    await finger.up(to);
    await nothingHappened(page, 'Health', 'a drag in an open dialog');
    await expect(dialog).toBeVisible();
    const [bFrom, bTo] = leftFrom(START_LEFT, 20);
    await finger.down(bFrom);
    await finger.drag(bFrom, bTo, 6, 16);
    await finger.up(bTo);
    await nothingHappened(page, 'Health', 'a drag on the backdrop');
    await expect(dialog).toBeVisible();
  }
  await page.keyboard.press('Escape');
  await expect(page.locator('dialog[open]')).toHaveCount(0);
  await settled(page);

  // Within 24 px of either edge.
  for (const [label, from, to] of [
    ['the right edge', { x: 385, y }, { x: 385 - width * 0.4, y }],
    ['the left edge', { x: 12, y }, { x: 12 + width * 0.4, y }],
  ] as const) {
    await finger.down(from);
    await finger.drag(from, to, 6, 16);
    await finger.up(to);
    await nothingHappened(page, 'Health', `a drag from ${label}`);
  }

  // A diagonal drag that starts vertical (|dx| is under 1.5 x |dy| at the lock): the browser scrolls and the
  // swipe is off for good. Its horizontal part (150 px, 38 % of the pane) would commit if it had locked
  // horizontally, so a swipe that locked late or ignored the first move would change the tab.
  {
    const dy = y > 400 ? -200 : 200;
    const from = { x: 250, y };
    const turn = { x: from.x, y: y + dy * 0.3 };
    const to = { x: from.x - 150, y: y + dy };
    await finger.down(from);
    await finger.drag(from, turn, 2, 16);
    await finger.drag(turn, to, 4, 16);
    await frame(page);
    const mid = await midDrag(page);
    expect(mid.ghosts, 'a vertical-first drag shows no skeleton').toBe(0);
    expect(await inlineTransform(page), 'a vertical-first drag does not move the pane').toBe('');
    await finger.up(to);
    await nothingHappened(page, 'Health', 'a diagonal drag that starts vertical');
  }

  // Two fingers: the second one cancels the gesture of the first.
  {
    const [from, to] = leftFrom(START_LEFT);
    await finger.down(from);
    await finger.down({ x: from.x - 40, y }, 2);
    await finger.drag(from, to, 6, 16);
    await finger.up(to);
    await finger.up({ x: from.x - 40, y }, 0, 2);
    await nothingHappened(page, 'Health', 'a two-finger touch');
  }

  // On Overview a drag to the right pulls back (the rubber band) and stays.
  await toTab(page, 'Overview', ['health']);
  {
    const oy = await freeY(page, START_RIGHT);
    const from = { x: START_RIGHT, y: oy };
    const to = { x: START_RIGHT + width * 0.4, y: oy };
    await finger.down(from);
    await finger.drag(from, to, 6, 16);
    await frame(page);
    const shift = await pane(page).evaluate(
      (el) => new DOMMatrix(getComputedStyle(el).transform).m41,
    );
    expect(shift, 'the pane is pulled').toBeGreaterThan(0);
    expect(shift, 'the pull is a third of the drag, not the drag').toBeLessThan(width * 0.4 * 0.5);
    await finger.up(to);
    await atRest(page, 'rubber band');
    await nothingHappened(page, 'Overview', 'the rubber band');
  }

  // A press held 500 ms and then dragged: the clock is the spec's (WAVES section 1.14), and the stamps follow it.
  await toTab(page, 'Health', ['overview', 'care']);
  {
    const [from, to] = leftFrom(START_LEFT);
    await page.clock.install();
    await finger.down(from);
    finger.hold(500);
    await page.clock.runFor(500);
    await finger.drag(from, to, 6, 16);
    await finger.up(to);
    await page.clock.resume();
    await nothingHappened(page, 'Health', 'a press held 500 ms');
  }
});

test('M3-2: a drag that locks one way and turns back past the start shows the other neighbour and stays on the tab', async ({
  page,
}) => {
  await openDemoHealth(page);
  const width = await paneWidth(page);
  const y = await freeY(page, 200);
  const start = { x: 200, y };
  const lock = { x: 180, y }; // 20 px to the left: the drag locks towards the next tab (Care)
  const finger = new Finger(page);

  /** Lock towards Care, then turn back past the start to `to`; the leading neighbour changes with the turn. */
  async function turnBack(to: Point, steps: number, what: string) {
    await finger.down(start);
    await finger.drag(start, lock, 2, 16);
    await frame(page);
    const led = await midDrag(page, 'care');
    expect(
      led.visible,
      `${what}: the Care neighbour leads while the drag is left of the start`,
    ).toEqual(['care']);
    await finger.drag(lock, to, steps, 16);
    await frame(page);
    const turned = await midDrag(page, 'care');
    expect(turned.lead?.visibility, `${what}: the Care neighbour is hidden again`).toBe('hidden');
    expect(
      turned.lead?.inlineTransform,
      `${what}: the Care neighbour has no inline transform`,
    ).toBe('');
    expect(turned.visible, `${what}: the Overview neighbour is the one shown`).toEqual([
      'overview',
    ]);
    expect(turned.ghosts, `${what}: no skeleton, Overview exists`).toBe(0);
    await finger.up(to);
    await atRest(page, what);
    await selected(page, 'Health');
    expect(
      await page.evaluate(() =>
        [...document.querySelectorAll<HTMLElement>('.tabpane')]
          .filter((el) => el.style.transform !== '')
          .map((el) => el.dataset.tab ?? ''),
      ),
      `${what}: no inline transform is left on the pane or a neighbour`,
    ).toEqual([]);
  }

  // To the other side by distance: lock at -20, release at +40 % of the pane.
  await turnBack({ x: 200 + width * 0.4, y }, 6, 'back past the start by distance');

  // To the other side by a fling: lock at -20, then 30 % to the right in 3 moves 16 ms apart.
  await settled(page);
  await waitForNeighbours(page, ['overview', 'care']);
  await turnBack({ x: 200 + width * 0.3, y }, 3, 'back past the start by a fling');
});

type FrameWindow = Window & { __nbMark?: Element; __nbFrames?: { top: number; panel: boolean }[] };

/** Init script: each frame, the marked element's top and whether it is the tab panel yet. */
test.describe('a wide touch screen', () => {
  test.use({ viewport: { width: 1024, height: 1366 } });

  // DEF-086: from 860 px the profile's panels scroll inside (`overflow: auto`). A scroll container starts its own
  // touch-action, so a drag that began on a panel was the browser's: one move, then `pointercancel`.
  test('M3-2: from 860 px a swipe that starts on a panel that scrolls inside commits, and the panel still scrolls', async ({
    page,
    browserName,
  }) => {
    test.skip(
      browserName !== 'chromium',
      "touch-action is the browser's: only CDP touch input reads it",
    );
    await openDemoHealth(page);
    const width = await paneWidth(page);
    const fraction = 0.4;
    // A free start point on a panel that scrolls inside, far enough right for a 40 % drag to stay on screen.
    const start = await page.evaluate(
      ({ ignored, reach }) => {
        const pane = document.querySelector<HTMLElement>('[role="tabpanel"]');
        if (!pane) throw new Error('no tab panel');
        const panels = [...pane.querySelectorAll<HTMLElement>('[data-area]')].filter(
          (el) =>
            /auto|scroll/.test(getComputedStyle(el).overflowY) && el.scrollHeight > el.clientHeight,
        );
        for (const [index, panel] of panels.entries()) {
          const r = panel.getBoundingClientRect();
          const x = Math.round(r.right - 40);
          if (x - reach < 40) continue;
          for (let y = r.top + 40; y < Math.min(r.bottom, window.innerHeight) - 40; y += 12) {
            const hit = document.elementFromPoint(x, y);
            if (!hit || !panel.contains(hit) || hit.closest(ignored)) continue;
            let sideways = false;
            for (let el: Element | null = hit; el && el !== pane; el = el.parentElement) {
              if (el.scrollWidth > el.clientWidth) sideways = true;
            }
            if (!sideways) return { x, y: Math.round(y), area: panel.dataset.area ?? '', index };
          }
        }
        return null;
      },
      { ignored: IGNORED, reach: width * fraction },
    );
    expect(start, 'a panel that scrolls inside, with a free start point').not.toBeNull();
    if (!start) return;
    const from = { x: start.x, y: start.y };
    const to = { x: start.x - width * fraction, y: start.y };
    const finger = new Finger(page);

    await finger.down(from);
    await finger.drag(from, to, 6, 16);
    await frame(page);
    expect(isLive(await midDrag(page)), 'the drag that started on the panel is live').toBe(true);
    await finger.up(to);
    await selected(page, 'Care');
    await atRest(page, 'from a panel');
    await settled(page);

    // Up and down inside that panel is still the browser's: the panel scrolls and the tab stays.
    await toTab(page, 'Health', ['overview', 'care']);
    const panel = pane(page).locator(`[data-area="${start.area}"]`);
    await expect(panel).toHaveJSProperty('scrollTop', 0);
    const box = await panel.boundingBox();
    if (!box) throw new Error('the panel has no box');
    const low = { x: box.x + box.width / 2, y: Math.min(box.y + box.height, 1366) - 60 };
    await finger.down(low);
    await finger.drag(low, { x: low.x, y: low.y - 200 }, 8, 16);
    await finger.up({ x: low.x, y: low.y - 200 });
    await expect
      .poll(() => panel.evaluate((el) => el.scrollTop), { message: 'the panel scrolled' })
      .toBeGreaterThan(0);
    await selected(page, 'Health');
  });
});

function jumpRecorder() {
  const w = window as FrameWindow;
  w.__nbFrames = [];
  const loop = () => {
    const el = w.__nbMark;
    if (el) {
      w.__nbFrames?.push({
        top: el.getBoundingClientRect().top,
        panel: el.getAttribute('role') === 'tabpanel',
      });
    }
    requestAnimationFrame(loop);
  };
  requestAnimationFrame(loop);
}

test('M3-2: the new pane stands where the neighbour stood, across the commit, at the top and scrolled', async ({
  page,
}) => {
  await page.addInitScript(jumpRecorder);
  await openDemoHealth(page);
  const width = await paneWidth(page);
  const finger = new Finger(page);

  /** One 40 % drag towards Care with the Care neighbour marked; returns the recorded frames and the scroll. */
  async function run(scrolled: boolean) {
    if (scrolled) {
      // A spacer as Health's last child: Care is then shorter than Health, so the browser clamps the scroll.
      await pane(page).evaluate((el) => {
        const spacer = document.createElement('div');
        spacer.setAttribute('data-test-spacer', '');
        spacer.style.cssText = 'height:2400px;flex-shrink:0';
        el.append(spacer);
      });
      await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
      await settled(page);
    }
    const x = START_LEFT;
    const y = await freeY(page, x);
    const from = { x, y };
    const to = { x: x - width * 0.4, y };
    const scrollBefore = await page.evaluate(() => window.scrollY);
    await neighbour(page, 'care').evaluate((el) => {
      (window as FrameWindow).__nbFrames = [];
      (window as FrameWindow).__nbMark = el;
    });
    await finger.down(from);
    await finger.drag(from, to, 6, 16);
    await frame(page);
    await finger.up(to);
    await selected(page, 'Care');
    await atRest(page, scrolled ? 'scrolled commit' : 'commit at the top');
    const frames = await page.evaluate(() => (window as FrameWindow).__nbFrames ?? []);
    const scrollAfter = await page.evaluate(() => window.scrollY);
    await page.evaluate(() => {
      (window as FrameWindow).__nbMark = undefined;
    });
    return { frames, scrollBefore, scrollAfter };
  }

  function expectNoJump(frames: { top: number; panel: boolean }[], what: string) {
    const first = frames.findIndex((f) => f.panel);
    expect(first, `${what}: a frame shows the marked element as the tab panel`).toBeGreaterThan(0);
    const before = frames[first - 1];
    const after = frames[first];
    expect(
      Math.abs((after?.top ?? NaN) - (before?.top ?? NaN)),
      `${what}: top ${before?.top} before, ${after?.top} after`,
    ).toBeLessThanOrEqual(1);
  }

  // At scroll 0.
  const top = await run(false);
  expectNoJump(top.frames, 'at the top');

  // Scrolled to the bottom of a Health pane that is 2400 px taller.
  await toTab(page, 'Health', ['overview', 'care']);
  const bottom = await run(true);
  expectNoJump(bottom.frames, 'scrolled');
  expect(
    bottom.scrollAfter,
    'the clamp and the step under the tab bar lowered the scroll',
  ).toBeLessThan(bottom.scrollBefore);
});

test('M3-8: at rest the neighbouring tabs are rendered but hidden, inert and unreachable', async ({
  page,
}) => {
  if (process.env.PETCARE_NEIGHBOURS_NOW) {
    // The forced run counts only if the flag took effect and both neighbours are there on the first read,
    // right after the tab's render: no settle, `aria-busy` or animation wait comes before it (AC-272).
    await startSession(page, 'demo');
    await page.getByTestId('pet-row').first().click();
    await expect(page.getByRole('tablist')).toBeVisible();
    await tab(page, 'Health').click();
    await selected(page, 'Health');
    await expect(pane(page)).toBeVisible();
    expect(
      await page.evaluate(
        () => (window as unknown as { __petcareNeighboursNow?: boolean }).__petcareNeighboursNow,
      ),
      'the forced flag reached the page',
    ).toBe(true);
    expect(await neighbourTabs(page), 'the two neighbours of Health, on the first read').toEqual([
      'care',
      'overview',
    ]);
    await settleAnimations(page);
  } else {
    await openDemoHealth(page);
  }
  expect(await neighbourTabs(page), 'the two neighbours of Health exist').toEqual([
    'care',
    'overview',
  ]);

  const read = await page.evaluate(() => {
    const detail = document.querySelector<HTMLElement>('.detail');
    if (!detail) throw new Error('no .detail');
    const root = document.documentElement;
    const panels = document.querySelectorAll('[role="tabpanel"]');
    const panel = panels[0];
    const before = panel?.previousElementSibling;
    const ids = [...document.querySelectorAll('[id]')].map((el) => el.id);
    return {
      neighbours: [...document.querySelectorAll<HTMLElement>('.tabpane.neighbour')].map((el) => ({
        tab: el.dataset.tab,
        visibility: getComputedStyle(el).visibility,
        inert: el.hasAttribute('inert'),
        ariaHidden: el.getAttribute('aria-hidden'),
        id: el.getAttribute('id'),
        role: el.getAttribute('role'),
        bottom: el.getBoundingClientRect().bottom,
      })),
      detailBottom: detail.getBoundingClientRect().bottom,
      panels: panels.length,
      panelIsFirstTabpane: detail.querySelector(':scope > .tabpane') === panel,
      beforeIsTabs:
        !!before &&
        (before.matches('[role="tablist"]') || !!before.querySelector('[role="tablist"]')),
      duplicateIds: ids.filter((id, i) => ids.indexOf(id) !== i),
      overflow: root.scrollWidth - root.clientWidth,
    };
  });
  expect(read.neighbours.map((n) => n.tab).sort()).toEqual(['care', 'overview']);
  for (const n of read.neighbours) {
    expect(n.visibility, `${n.tab}: visibility`).toBe('hidden');
    expect(n.inert, `${n.tab}: inert`).toBe(true);
    expect(n.ariaHidden, `${n.tab}: aria-hidden`).toBe('true');
    expect(n.id, `${n.tab}: no id`).toBeNull();
    expect(n.role, `${n.tab}: no role`).toBeNull();
    // A sub-pixel of layout rounding is not a neighbour that reaches below `.detail`.
    expect(n.bottom, `${n.tab}: bottom is at or above .detail's bottom`).toBeLessThanOrEqual(
      read.detailBottom + 0.5,
    );
  }
  expect(read.panels, 'exactly one role="tabpanel"').toBe(1);
  expect(read.panelIsFirstTabpane, "the tab panel is .detail's first .tabpane child").toBe(true);
  expect(read.beforeIsTabs, "the tab panel's previousElementSibling is the tab bar").toBe(true);
  expect(read.duplicateIds, 'every id in the document is unique').toEqual([]);
  expect(read.overflow, 'no sideways overflow').toBeLessThanOrEqual(0);

  // Tab from the tab bar through the page never reaches an element inside a neighbour.
  await tab(page, 'Health').focus();
  const visited: { inNeighbour: boolean; inPanel: boolean; desc: string }[] = [];
  for (let i = 0; i < 150; i++) {
    await page.keyboard.press('Tab');
    const at = await page.evaluate(() => {
      const el = document.activeElement;
      const gone = !el || el === document.body || el === document.documentElement;
      return {
        gone,
        back: el?.id === 'tab-health',
        inNeighbour: !!el?.closest('.tabpane.neighbour'),
        inPanel: !!el?.closest('[role="tabpanel"]'),
        desc: el ? `${el.tagName.toLowerCase()}${el.id ? `#${el.id}` : ''}` : 'none',
      };
    });
    if (at.gone || at.back) break;
    visited.push(at);
  }
  expect(
    visited.filter((v) => v.inNeighbour).map((v) => v.desc),
    'focus never lands inside a neighbour',
  ).toEqual([]);
  expect(
    visited.filter((v) => v.inPanel).length,
    'the walk went through the selected pane',
  ).toBeGreaterThan(0);

  // axe, with the a11y.spec.ts configuration.
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await settleAnimations(page);
  const results = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
    .analyze();
  const blocking = results.violations
    .filter((v) => v.impact === 'serious' || v.impact === 'critical')
    .map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(' | ')}`);
  expect(blocking, 'serious or critical axe violations with the neighbours rendered').toEqual([]);
});

test('M3-9: without touch the profile renders only the selected tab', async ({
  browser,
  browserName,
}) => {
  test.skip(browserName !== 'chromium', 'WebKit has no requestIdleCallback; AC-273 reads Chromium');
  for (const size of [
    { width: 1280, height: 800 },
    { width: 390, height: 844 },
  ]) {
    const label = `${size.width}x${size.height}`;
    const context = await browser.newContext({
      viewport: size,
      hasTouch: false,
      reducedMotion: 'no-preference',
      baseURL: appBaseURL(),
    });
    context.setDefaultTimeout(15_000);
    const page = await context.newPage();
    try {
      await startSession(page, 'demo');
      await page.getByTestId('pet-row').first().click();
      await tab(page, 'Health').click();
      await selected(page, 'Health');
      await settleAnimations(page);
      // Two idle callbacks (500 ms timeout each) have run in the page: the scheduler has had its turns.
      const idle = (n: number) =>
        page.evaluate(async (n) => {
          for (let i = 0; i < n; i++)
            await new Promise<void>((r) => requestIdleCallback(() => r(), { timeout: 500 }));
        }, n);
      const count = () =>
        page.evaluate(() => ({
          neighbours: document.querySelectorAll('.tabpane.neighbour').length,
          panes: document.querySelectorAll('.detail > .tabpane').length,
          panels: document.querySelectorAll('.detail > .tabpane[role="tabpanel"]').length,
        }));
      await idle(2);
      expect(await count(), `${label}: only the selected tab, before the tap`).toEqual({
        neighbours: 0,
        panes: 1,
        panels: 1,
      });
      await tab(page, 'Care').click();
      await selected(page, 'Care');
      await settleAnimations(page);
      await idle(2);
      expect(await count(), `${label}: only the selected tab, after the tap`).toEqual({
        neighbours: 0,
        panes: 1,
        panels: 1,
      });
    } finally {
      await context.close();
    }
  }
});

test('M3-4: a committed swipe moves focus to the new tab and announces nothing', async ({
  page,
}) => {
  await openDemoHealth(page);
  const width = await paneWidth(page);
  const y = await freeY(page, START_LEFT);
  const from = { x: START_LEFT, y };
  const to = { x: START_LEFT - width * 0.4, y };
  const statusText = (): Promise<string[]> => page.locator('[role="status"]').allTextContents();

  // Focus is on a control in the old pane.
  const control: Locator = pane(page).getByRole('button').first();
  await control.focus();
  await expect(control).toBeFocused();
  const before = await statusText();

  const finger = new Finger(page);
  await finger.down(from);
  await finger.drag(from, to, 6, 16);
  await finger.up(to);
  await selected(page, 'Care');
  await expect(tab(page, 'Care')).toBeFocused();
  await atRest(page, 'commit');
  await settled(page);
  expect(await statusText(), 'the role="status" text is unchanged').toEqual(before);
});
