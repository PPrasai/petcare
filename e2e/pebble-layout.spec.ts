import { expect, test } from './support/test';
import type { Page } from './support/test';
import { addPet, signUp } from './support/app';
import { expectedTracks } from './support/desktop-layouts';
import { LAYOUT_THEMES, forEachCell, walkScreens } from './support/matrix';

// QA-40: every screen state is built from the Pebble kit and fits its width. The six rules are
// SPEC-petcare-003 §6.1. Sheets and dialogs (kind `overlay`) have no page structure, so they are
// held to the rules that are about the box, the fonts and the touch targets.
const BLOCKS = [
  '.greet',
  '.card',
  '.disc',
  '.two',
  '.stack',
  '.empty',
  '.banner',
  '.alert',
  '.seg',
  '.strip',
  '.tabs',
  '.tabpane',
  '.acts',
  'form',
  // The pet chips of the Emergency hub, built in P1 and not a card.
  '.tags',
  '.sheetdlg',
  // PR 4 keeps confirmation dialogs mounted so they can leave with an exit (SPEC-petcare-003 §5.12.2, §6.1 rule 3):
  // a closed one has no box, an open one sits in the top layer.
  'dialog.modal',
  // Home and the profile header, built in P1 from the mock. SPEC-petcare-003 §6.1 rule 3 omits them
  // (DIS-petcare-005), so they are accepted here, as the h1 holder `.ph` is below.
  '.plist',
  '.back',
  '.ph',
  // The always-present live region of the finder page's board (DIS-petcare-015 F3): visually hidden, so no block.
  '.vh',
];

// QA-40 rule 5, the controls that are measured by their hit area and not by their own box (SPEC-petcare-003
// §6.1; v0.10.0 the picker, v0.13.0 DEF-012): the photo button, the sync link and the link in the sidebar's
// pets heading.
const HIT_CONTROLS = [
  '.camslot .camb',
  'a.sync',
  '.sbsec a',
  'button.pick',
  '.pickpanel [role=option]',
  'button.pickx',
  // ESC-006 default: .seg buttons hold the same 44 px (32 px fine pointer) hit area (UQ-08, QA-64).
  '.seg button',
];

interface HitProbe {
  selectors: string[];
  size: number;
  /** The dedicated test opens nothing and does not scroll, so each control found must pass. */
  strict: boolean;
}

/**
 * S5-7: the `size` px box centred on each control's bounding box; `elementFromPoint` 1 px inside the
 * midpoint of each of its four edges must return the control or an element inside it. In the matrix
 * (not strict) a control is skipped when `elementFromPoint` at its own centre does not return it (it is
 * under a modal or a sticky bar) or when its probe box is not wholly inside the viewport. A box that a fixed or
 * sticky bar part-covers is scrolled to the centre and probed again; it fails only if it still does.
 * Runs in the page.
 */
function probeHitAreas({ selectors, size, strict }: HitProbe) {
  const problems: string[] = [];
  const found: string[] = [];
  const half = size / 2;
  for (const el of document.querySelectorAll(selectors.join(','))) {
    const r = el.getBoundingClientRect();
    const s = getComputedStyle(el);
    if (r.width <= 0 || r.height <= 0 || s.visibility === 'hidden') continue;
    const cx = r.left + r.width / 2;
    const cy = r.top + r.height / 2;
    const inside = (hit: Element | null) => hit !== null && (hit === el || el.contains(hit));
    const wholly =
      cx - half >= 0 &&
      cy - half >= 0 &&
      cx + half <= window.innerWidth &&
      cy + half <= window.innerHeight;
    const name = `${el.tagName.toLowerCase()}.${el.className} "${(el.getAttribute('aria-label') ?? el.textContent ?? '').trim().slice(0, 24)}"`;
    if (!strict && (!wholly || !inside(document.elementFromPoint(cx, cy)))) continue;
    found.push(name);
    const probeEdges = (suffix: string) => {
      const box = el.getBoundingClientRect();
      const x0 = box.left + box.width / 2;
      const y0 = box.top + box.height / 2;
      const edges: [string, number, number][] = [
        ['top', x0, y0 - half + 1],
        ['bottom', x0, y0 + half - 1],
        ['left', x0 - half + 1, y0],
        ['right', x0 + half - 1, y0],
      ];
      const out: { edge: string; hit: Element | null; message: string }[] = [];
      for (const [edge, x, y] of edges) {
        const hit = document.elementFromPoint(x, y);
        if (!inside(hit)) {
          out.push({
            edge,
            hit,
            message: `${name} does not own its ${size} px hit box at the ${edge} edge (${hit?.tagName.toLowerCase()}.${hit?.className} at ${Math.round(x)},${Math.round(y)}; control ${Math.round(box.left)},${Math.round(box.top)} ${Math.round(box.width)}x${Math.round(box.height)})${suffix}`,
          });
        }
      }
      return out;
    };
    const fixedOrSticky = (node: Element | null) => {
      for (let n = node; n; n = n.parentElement) {
        const position = getComputedStyle(n).position;
        if (position === 'fixed' || position === 'sticky') return true;
      }
      return false;
    };
    let failed = probeEdges('');
    // In the matrix, a control whose 44 px box crosses a fixed or sticky bar depends on the scroll position:
    // scroll it to the centre and probe again. Only a box that still fails then is a problem (SPEC-003 5.10.6 S5-7).
    if (!strict && failed.some((f) => f.hit && !el.contains(f.hit) && fixedOrSticky(f.hit))) {
      const scrollers: [Element, number, number][] = [];
      for (let n: Element | null = el; n; n = n.parentElement)
        if (n.scrollTop !== 0 || n.scrollHeight > n.clientHeight)
          scrollers.push([n, n.scrollLeft, n.scrollTop]);
      const [wx, wy] = [window.scrollX, window.scrollY];
      el.scrollIntoView({ block: 'center', inline: 'nearest' });
      failed = probeEdges(' (after scrolling to centre)');
      for (const [n, left, top] of scrollers) {
        n.scrollLeft = left;
        n.scrollTop = top;
      }
      window.scrollTo(wx, wy);
    }
    for (const f of failed) problems.push(f.message);
  }
  return { problems, found };
}

/** The expected track count by (rounded) content width, for every width the shell can give main. */
function tracksTable(layout: string | undefined): Record<number, number> {
  const table: Record<number, number> = {};
  if (!layout) return table;
  for (let w = 300; w <= 2000; w++) table[w] = expectedTracks(layout, w);
  return table;
}

forEachCell(
  'layout',
  (cell, browser) =>
    walkScreens(cell, browser, async (page, screen) => {
      const overlay = screen.kind === 'overlay';
      const problems = await page.evaluate(
        ({ blocks, overlay, two, narrow, desk, fine, tracksFor }) => {
          const problems: string[] = [];
          const visible = (el: Element) => {
            const r = el.getBoundingClientRect();
            const s = getComputedStyle(el);
            return r.width > 0 && r.height > 0 && s.visibility !== 'hidden';
          };

          // 1. no horizontal overflow
          const doc = document.documentElement;
          if (doc.scrollWidth - doc.clientWidth > 0) {
            problems.push(`horizontal overflow of ${doc.scrollWidth - doc.clientWidth}px`);
          }

          // 1b. a segmented group and a field lie inside the box that clips them (DEF-036). scrollWidth cannot see a
          // row that a sheet clips, and a `1fr` grid track grows to its content, so the field itself runs past the sheet.
          const clipper = (el: Element) => {
            for (let n = el.parentElement; n; n = n.parentElement) {
              if (getComputedStyle(n).overflowX !== 'visible') return n;
            }
            return null;
          };
          const describe = (el: Element) =>
            `${el.tagName.toLowerCase()}${el.className ? `.${String(el.className).trim().split(/\s+/).join('.')}` : ''}`;
          for (const el of document.querySelectorAll('.seg, .fld')) {
            if (!visible(el)) continue;
            const box = el.getBoundingClientRect();
            const holder = clipper(el);
            let left: number;
            let right: number;
            if (holder) {
              const room = holder.getBoundingClientRect();
              const style = getComputedStyle(holder);
              left = room.left + parseFloat(style.borderLeftWidth) - box.left;
              right = box.right - (room.right - parseFloat(style.borderRightWidth));
            } else {
              left = -box.left;
              right = box.right - doc.clientWidth;
            }
            if (left > 1 || right > 1) {
              const label = (
                el.querySelector('.label')?.textContent ??
                el.closest('.fld')?.querySelector('.label')?.textContent ??
                el.getAttribute('aria-label') ??
                ''
              )
                .trim()
                .slice(0, 40);
              problems.push(
                `${describe(el)} '${label}' overflows its clipping container (${holder ? describe(holder) : 'viewport'}) by ${Math.round(Math.max(left, right))} px (${left > 1 ? 'left' : 'right'} edge)`,
              );
            }
          }

          if (!overlay) {
            // 2. exactly one h1, inside a Pebble title holder
            const h1s = [...document.querySelectorAll('h1')].filter(visible);
            if (h1s.length !== 1) problems.push(`${h1s.length} h1 elements, expected 1`);
            else if (!h1s[0]?.closest('.greet, .authcard, .public, .empty, .ph')) {
              problems.push('the h1 is not inside .greet, .authcard, .public, .empty or .ph');
            }

            // 3. every direct child of the content root is a Pebble block
            const roots = document.querySelector('.authwrap, .public')
              ? [document.querySelector('.authwrap, .public')]
              : document.querySelector('main .split')
                ? [...document.querySelectorAll('main .listcol, main .detail')]
                : [document.querySelector('main')];
            for (const root of roots) {
              for (const child of root?.children ?? []) {
                if (!child.matches(blocks.join(','))) {
                  problems.push(
                    `<${child.tagName.toLowerCase()} class="${child.className}"> is not a Pebble block`,
                  );
                }
              }
            }

            // 4. two-column screens; from 860 px a panel grid has the tracks of its tier (SPEC-petcare-004 5.5)
            if (desk && !narrow) {
              const main = document.querySelector('main');
              const grid = document.querySelector(
                'main .two[data-layout]:not(.tabpane.neighbour *)',
              );
              const box = main ? getComputedStyle(main) : null;
              const content = box
                ? (main as HTMLElement).clientWidth -
                  parseFloat(box.paddingLeft) -
                  parseFloat(box.paddingRight)
                : 0;
              const tracks = grid
                ? getComputedStyle(grid).gridTemplateColumns.split(' ').filter(Boolean).length
                : 0;
              const expected = tracksFor[Math.round(content)] ?? 1;
              if (grid?.getAttribute('data-layout') !== desk)
                problems.push(
                  `the panel grid is ${grid?.getAttribute('data-layout')}, expected ${desk}`,
                );
              // A flowing grid has one track per column that has a panel, so fewer when a panel is absent.
              else if (
                grid.hasAttribute('data-flow')
                  ? tracks < 1 || tracks > expected
                  : tracks !== expected
              )
                problems.push(
                  `.two[data-layout=${desk}] has ${tracks} columns in a ${Math.round(content)} px column, expected ${expected}`,
                );
            } else if (two) {
              const grid = document.querySelector('.two:not(.tabpane.neighbour *)');
              const tracks = grid
                ? getComputedStyle(grid).gridTemplateColumns.split(' ').filter(Boolean).length
                : 0;
              const expected = narrow ? 1 : 2;
              if (tracks !== expected)
                problems.push(`.two has ${tracks} columns, expected ${expected}`);
            }
          }

          // 5. hit areas in .sech, .line and .tog: 44 px, or 32 px from 860 px with a fine pointer
          const min = fine ? 31.5 : 43.5;
          const controls = 'a, button, input:not([type=hidden]), select, textarea, summary';
          for (const holder of document.querySelectorAll('.sech, .line, .tog')) {
            for (const el of holder.querySelectorAll(controls)) {
              if (!visible(el)) continue;
              const r = el.getBoundingClientRect();
              if (r.width < min || r.height < min) {
                problems.push(
                  `${el.tagName.toLowerCase()} "${(el.textContent ?? '').trim().slice(0, 24)}" is ${Math.round(r.width)}x${Math.round(r.height)}`,
                );
              }
            }
          }

          // 6. the vendored faces
          const family = (value: string) => value.split(',')[0]?.trim().replace(/["']/g, '');
          const root = getComputedStyle(doc);
          const body = family(getComputedStyle(document.body).fontFamily);
          if (body !== family(root.getPropertyValue('--fb'))) problems.push(`body font is ${body}`);
          for (const h of document.querySelectorAll('h1, h2')) {
            if (!visible(h)) continue;
            const face = family(getComputedStyle(h).fontFamily);
            if (face !== family(root.getPropertyValue('--fd')))
              problems.push(`${h.tagName} font is ${face}`);
          }

          // 7. reduced motion (the matrix emulates it): no transition of more than 0 s on any property
          // but opacity (read from computed styles, elements and their ::before and ::after), and no
          // `animation-name` other than `none` unless its computed `animation-duration` is 0 s or every
          // keyframe of the `@keyframes` rule it names sets only opacity (read from document.styleSheets,
          // CSSKeyframesRule). SPEC-petcare-003 §6.1 rule 7 as amended; read at rest, in every cell
          // (RACC-06). A running animation seen through document.getAnimations() is checked as well.
          const seconds = (value: string) =>
            value.endsWith('ms') ? parseFloat(value) / 1000 : parseFloat(value);
          const list = (value: string) => value.split(',').map((v) => v.trim());
          // Which @keyframes set only opacity: read from the style sheets, groups (media, supports, layer)
          // included. A name defined twice counts as opacity-only only when every definition is.
          const opacityOnly = new Map<string, boolean>();
          const NOT_SET = new Set(['animation-timing-function', 'animation-composition']);
          const readRules = (rules: CSSRuleList) => {
            for (const rule of rules) {
              if (rule instanceof CSSKeyframesRule) {
                let only = true;
                for (const frame of rule.cssRules) {
                  if (!(frame instanceof CSSKeyframeRule)) continue;
                  for (let i = 0; i < frame.style.length; i++) {
                    const property = frame.style.item(i);
                    if (property !== 'opacity' && !NOT_SET.has(property)) only = false;
                  }
                }
                opacityOnly.set(rule.name, (opacityOnly.get(rule.name) ?? true) && only);
              } else if ('cssRules' in rule) {
                readRules((rule as CSSGroupingRule).cssRules);
              }
            }
          };
          for (const sheet of document.styleSheets) {
            try {
              readRules(sheet.cssRules);
            } catch {
              // a sheet from another origin cannot be read: the product ships none
            }
          }
          const motion = (el: Element, pseudo: string | null) => {
            const s = getComputedStyle(el, pseudo);
            const where = `<${el.tagName.toLowerCase()} class="${el.getAttribute('class') ?? ''}">${pseudo ?? ''}`;
            const props = list(s.transitionProperty);
            const durations = list(s.transitionDuration);
            props.forEach((prop, i) => {
              const duration = seconds(durations[i % durations.length] ?? '0s');
              if (prop !== 'opacity' && duration > 0) {
                problems.push(
                  `${where} transitions ${prop} over ${duration}s under reduced motion`,
                );
              }
            });
            const names = list(s.animationName);
            const spans = list(s.animationDuration);
            names.forEach((name, i) => {
              if (name === 'none') return;
              const duration = seconds(spans[i % spans.length] ?? '0s');
              if (duration === 0 || opacityOnly.get(name) === true) return;
              problems.push(
                `${where} runs animation ${name} over ${duration}s that sets more than opacity under reduced motion`,
              );
            });
          };
          if (matchMedia('(prefers-reduced-motion: reduce)').matches) {
            for (const el of document.querySelectorAll('*')) {
              motion(el, null);
              motion(el, '::before');
              motion(el, '::after');
            }
            const NOT_PROPERTIES = new Set(['offset', 'computedOffset', 'easing', 'composite']);
            for (const animation of document.getAnimations()) {
              const effect = animation.effect;
              if (!(effect instanceof KeyframeEffect)) continue;
              const timing = effect.getComputedTiming();
              // A duration of 0 s is allowed; so is an animation whose every keyframe sets only opacity.
              if (Number(timing.duration) === 0) continue;
              const properties = new Set(
                effect
                  .getKeyframes()
                  .flatMap((frame) => Object.keys(frame))
                  .filter((key) => !NOT_PROPERTIES.has(key)),
              );
              const others = [...properties].filter((key) => key !== 'opacity');
              if (others.length > 0) {
                const target = effect.target;
                const name =
                  animation instanceof CSSAnimation
                    ? `animation ${animation.animationName}`
                    : animation instanceof CSSTransition
                      ? `transition ${animation.transitionProperty}`
                      : 'an animation';
                problems.push(
                  `<${target?.tagName.toLowerCase() ?? '?'} class="${target?.getAttribute('class') ?? ''}">${effect.pseudoElement ?? ''} runs ${name} that sets ${others.join(', ')} under reduced motion`,
                );
              }
            }
          } else {
            problems.push('prefers-reduced-motion: reduce is not emulated in this cell');
          }
          return problems;
        },
        {
          blocks: BLOCKS,
          overlay,
          two: screen.two === true,
          narrow: cell.width.w < 860,
          desk: screen.desk?.layout ?? '',
          fine: cell.width.w >= 860 && !cell.width.touch,
          // The tracks a layout has at each content width this page could have: filled below.
          tracksFor: tracksTable(screen.desk?.layout),
        },
      );
      const fine = cell.width.w >= 860 && !cell.width.touch;
      const hit = await page.evaluate(probeHitAreas, {
        selectors: HIT_CONTROLS,
        size: fine ? 32 : 44,
        strict: false,
      });
      return [...problems, ...hit.problems];
    }),
  LAYOUT_THEMES,
);

// S5-7 (DEF-012, AC-164): the dedicated test. It opens nothing and does not scroll, so every control
// is measured here at least once. 390 x 844 with touch, then 1280 x 800 with a fine pointer.
test('S5-7: the photo button, the sync link and the sidebar Add a pet link each have a full hit area', async ({
  browser,
}) => {
  const png = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
    'base64',
  );
  const probe = async (page: Page, selectors: string[], size: number) => {
    const { problems, found } = await page.evaluate(probeHitAreas, {
      selectors,
      size,
      strict: true,
    });
    expect(found, `${selectors.join(', ')} is shown`).toHaveLength(1);
    expect(problems).toEqual([]);
  };

  const phone = await browser.newContext({
    viewport: { width: 390, height: 844 },
    hasTouch: true,
  });
  try {
    const page = await phone.newPage();
    await signUp(page, 'hit390');
    await addPet(page, 'Momo');
    // Nothing is opened and the page is not scrolled from here on.
    await probe(page, ['button.camb'], 44);
    await probe(page, ['a.sync'], 44);
    await page.getByTestId('pet-photo-input').setInputFiles({
      name: 'one.png',
      mimeType: 'image/png',
      buffer: png,
    });
    await expect(page.getByRole('img', { name: 'Photo of Momo' }).first()).toBeVisible();
    await expect(page.locator('details.moremenu summary.camb')).toBeVisible();
    await probe(page, ['summary.camb'], 44);
  } finally {
    await phone.close();
  }

  const desk = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  try {
    const page = await desk.newPage();
    await signUp(page, 'hit1280');
    await addPet(page, 'Momo');
    const app = page.locator('.app');
    await expect(app).toHaveAttribute('data-sidebar', 'expanded');
    await probe(page, ['.sbsec a'], 32);
    await probe(page, ['.sbfoot a.sync'], 32);
    await page.getByRole('button', { name: 'Collapse sidebar' }).click();
    await expect(app).toHaveAttribute('data-sidebar', 'collapsed');
    await probe(page, ['.sbsec a'], 32);
    await probe(page, ['.sbfoot a.sync'], 32);
  } finally {
    await desk.close();
  }
});
