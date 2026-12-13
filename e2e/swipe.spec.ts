import { expect, test } from './support/test';
import type { CDPSession, Locator, Page } from './support/test';
import { startSession } from './support/matrix';
import { settleAnimations } from './support/motion';

// QA-78, SPEC-petcare-003 §5.12.3 M3-2, M3-3 and M3-4 (AC-234, AC-235, AC-236), UQ-22, UQ-10, UQ-11, Q1, Q2.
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
const pane = (page: Page) => page.getByRole('tabpanel');
const ghosts = (page: Page) => page.locator('.tabpane.ghost');
const selected = (page: Page, name: string) =>
  expect(tab(page, name)).toHaveAttribute('aria-selected', 'true');

/** Reads the pane while a finger is down. */
const midDrag = (page: Page) =>
  page.evaluate(() => {
    const pane = document.querySelector<HTMLElement>('[role="tabpanel"]');
    if (!pane) throw new Error('no tab panel');
    const ghost = pane.nextElementSibling;
    const before = pane.previousElementSibling;
    const root = document.documentElement;
    return {
      transform: getComputedStyle(pane).transform,
      ghosts: document.querySelectorAll('.tabpane.ghost').length,
      ghostIsNext: !!ghost && ghost.classList.contains('ghost'),
      ghostHidden: ghost?.getAttribute('aria-hidden') === 'true' && ghost.hasAttribute('inert'),
      beforeIsTabs:
        !!before &&
        (before.matches('[role="tablist"]') || !!before.querySelector('[role="tablist"]')),
      overflow: root.scrollWidth - root.clientWidth,
    };
  });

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
}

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

test('M3-2: the pane follows the finger, shows a skeleton, and commits past a third or on a fling', async ({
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

  // 1. A drag to 40 %: the pane follows, a skeleton waits beside it, the page does not widen; release commits.
  await page.evaluate(() => ((window as ProbeWindow).__touch ?? []).splice(0));
  await finger.down(from);
  await finger.drag(from, at(0.4), 6, 16);
  await frame(page);
  const mid = await midDrag(page);
  expect(mid.transform, 'the pane follows the finger').not.toBe('none');
  expect(mid.ghosts, 'one skeleton').toBe(1);
  expect(mid.ghostIsNext, "the skeleton is the pane's nextElementSibling").toBe(true);
  expect(mid.ghostHidden, 'the skeleton is aria-hidden and inert').toBe(true);
  expect(mid.beforeIsTabs, "the pane's previousElementSibling is still the tab bar").toBe(true);
  expect(mid.overflow, 'no sideways overflow mid-drag').toBeLessThanOrEqual(0);
  await finger.up(at(0.4));
  await selected(page, 'Care');
  await atRest(page, '40 %');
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
  await tab(page, 'Health').click();
  await selected(page, 'Health');
  await settled(page);
  await finger.down(from);
  await finger.drag(from, at(0.4), 6, 16);
  await finger.drag(at(0.4), at(0.1), 4, 16);
  await frame(page);
  expect((await midDrag(page)).ghosts, 'the drag is live at 10 %').toBe(1);
  await finger.up(at(0.1));
  await atRest(page, 'back to 10 %');
  await settled(page);
  await selected(page, 'Health');

  // 3. A fling: 30 % in 3 moves 16 ms apart commits.
  await finger.down(from);
  await finger.drag(from, at(0.3), 3, 16);
  await finger.up(at(0.3));
  await selected(page, 'Care');
  await atRest(page, 'fling');
  await settled(page);

  // 4. A slow 30 %: 12 moves 100 ms apart does not.
  await tab(page, 'Health').click();
  await selected(page, 'Health');
  await settled(page);
  await finger.down(from);
  await finger.drag(from, at(0.3), 12, 100);
  await frame(page);
  expect((await midDrag(page)).ghosts, 'the slow drag is live').toBe(1);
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
  const meas = page.locator("[data-area='meas']");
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
  const scroller = page.locator('.tscroll').first();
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
  const field = page.getByLabel('swipe probe');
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
  await tab(page, 'Overview').click();
  await selected(page, 'Overview');
  await settled(page);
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
  await tab(page, 'Health').click();
  await selected(page, 'Health');
  await settled(page);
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

test('M3-2: a drag that locks one way, goes back past the start and is released, stays on the tab', async ({
  page,
}) => {
  await openDemoHealth(page);
  const width = await paneWidth(page);
  const y = await freeY(page, 200);
  const start = { x: 200, y };
  const lock = { x: 180, y }; // 20 px to the left: the drag locks towards the next tab
  const finger = new Finger(page);

  // To the other side by distance: lock at -20, release at +40 % of the pane.
  await finger.down(start);
  await finger.drag(start, lock, 2, 16);
  await finger.drag(lock, { x: 200 + width * 0.4, y }, 6, 16);
  await frame(page);
  expect((await midDrag(page)).ghosts, 'the drag is live, past the start').toBe(1);
  await finger.up({ x: 200 + width * 0.4, y });
  await atRest(page, 'back past the start by distance');
  await selected(page, 'Health');

  // To the other side by a fling: lock at -20, then 30 % to the right in 3 moves 16 ms apart.
  await settled(page);
  await finger.down(start);
  await finger.drag(start, lock, 2, 16);
  await finger.drag(lock, { x: 200 + width * 0.3, y }, 3, 16);
  await finger.up({ x: 200 + width * 0.3, y });
  await atRest(page, 'back past the start by a fling');
  await selected(page, 'Health');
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
