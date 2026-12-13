import { test } from './support/test';
import type { Cell, Theme } from './support/matrix';
import { walkScreens } from './support/matrix';

// QA-60 (SPEC-petcare-003 5.9.4, P1-4.1 to P1-4.3): avatars are drawn at the size their CSS was
// computed for, the LOST text clears the rounded corner, the badge and the care dot, and no
// container clips a halo, a care dot or a news dot.
const STATES = [
  'S-10 lost and news',
  'S-11 lost',
  'S-10 remembered',
  'S-11 passed away',
  'S-33 lost',
  // The only fingerprinted state with a lost pet in the profile strip (44 px, with the care dot).
  'S-11 news elsewhere',
  // The passed-away hero (96 px, halo) on S-33 (IF-012, review P14-04).
  'S-33 passed away',
];

// 820 is the tablet width of the spec; the matrix's own middle width is 900.
const WIDTHS = [
  { w: 390, h: 844, touch: true },
  { w: 820, h: 1000, touch: false },
  { w: 1280, h: 800, touch: false },
] as const;
const THEMES: Theme[] = ['light', 'dark'];

for (const width of WIDTHS) {
  for (const theme of THEMES) {
    const cell: Cell = { width, theme, label: `${width.w}/${theme}` };
    test(`avatar clip @${cell.label}`, async ({ browser }) => {
      test.setTimeout(600_000);
      await walkScreens(
        cell,
        browser,
        async (page, screen) => {
          if (!STATES.includes(screen.id)) return [];
          // Let the display font settle: the LOST text width depends on it.
          await page.evaluate(() => document.fonts.ready);
          return page.evaluate(
            ({ id, w }) => {
              const problems: string[] = [];
              const seen = (el: Element) => {
                const r = el.getBoundingClientRect();
                return r.width > 0 && r.height > 0;
              };
              const name = (el: Element) => `${el.tagName.toLowerCase()}.${el.className}`;
              const overlap = (a: DOMRect, b: DOMRect) =>
                a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;

              // P1-4.1: the inline --s is the drawn size.
              const avs = [...document.querySelectorAll<HTMLElement>('.av')].filter(seen);
              for (const av of avs) {
                const s = parseFloat(getComputedStyle(av).getPropertyValue('--s'));
                const w = av.getBoundingClientRect().width;
                if (Math.abs(s - w) > 0.5)
                  problems.push(`.av --s is ${s}px but it is drawn ${w}px`);
              }

              // P1-4.2: the LOST text clears the corner, the badge and the care dot.
              let tags = 0;
              for (const tag of document.querySelectorAll<HTMLElement>('.avwrap.lost .avtag')) {
                if (!tag.textContent?.trim() || !seen(tag)) continue;
                tags += 1;
                const wrap = tag.closest('.avwrap');
                const av = tag.closest('.av');
                if (!wrap || !av) continue;
                const range = document.createRange();
                range.selectNodeContents(tag);
                const text = range.getBoundingClientRect();
                const box = av.getBoundingClientRect();
                const r = parseFloat(getComputedStyle(av).borderTopLeftRadius);
                const need = r - Math.sqrt(r * r - (r - 4) * (r - 4));
                const left = text.left - box.left;
                if (left < need - 0.01) {
                  problems.push(
                    `LOST text starts ${left.toFixed(1)}px from the photo's left, needs ${need.toFixed(1)}px (r ${r.toFixed(1)}, ${box.width}px avatar)`,
                  );
                }
                for (const other of wrap.querySelectorAll('.camslot, .sdot')) {
                  if (seen(other) && overlap(text, other.getBoundingClientRect())) {
                    problems.push(`LOST text overlaps ${name(other)} (${box.width}px avatar)`);
                  }
                }
              }

              // P1-4.3: nothing an avatar overhangs is clipped by an ancestor.
              const bounds = (el: Element) => {
                const r = el.getBoundingClientRect();
                if (!el.classList.contains('halo')) return r;
                const shadow = getComputedStyle(el).boxShadow;
                const lengths = [
                  ...shadow.replace(/rgba?\([^)]*\)/g, '').matchAll(/(-?[\d.]+)px/g),
                ];
                const [, , blur = 0, spread = 0] = lengths.map((m) => parseFloat(m[1] ?? '0'));
                const g = Math.max(0, blur) + Math.max(0, spread);
                return new DOMRect(r.x - g, r.y - g, r.width + 2 * g, r.height + 2 * g);
              };
              let decorations = 0;
              for (const deco of document.querySelectorAll('.halo, .sdot, .ndot')) {
                if (!seen(deco)) continue;
                decorations += 1;
                const r = bounds(deco);
                if (
                  deco.classList.contains('halo') &&
                  getComputedStyle(deco).boxShadow === 'none'
                ) {
                  problems.push('.halo has no glow');
                }
                for (let a = deco.parentElement; a; a = a.parentElement) {
                  const s = getComputedStyle(a);
                  // Each axis clips on its own computed value: `overflow-x: clip` leaves the other
                  // axis visible (CSS Overflow 3), and any other pair computes to two clipping axes.
                  const clipsX = s.overflowX !== 'visible';
                  const clipsY = s.overflowY !== 'visible';
                  if (clipsX || clipsY) {
                    const b = a.getBoundingClientRect();
                    const out = [
                      clipsY && r.top < b.top - 0.01 && `top ${(b.top - r.top).toFixed(1)}`,
                      clipsX && r.left < b.left - 0.01 && `left ${(b.left - r.left).toFixed(1)}`,
                      clipsX &&
                        r.right > b.right + 0.01 &&
                        `right ${(r.right - b.right).toFixed(1)}`,
                      clipsY &&
                        r.bottom > b.bottom + 0.01 &&
                        `bottom ${(r.bottom - b.bottom).toFixed(1)}`,
                    ].filter(Boolean);
                    if (out.length) {
                      problems.push(
                        `${name(deco)} is clipped by ${name(a)} (${out.join(', ')} px past it)`,
                      );
                    }
                  }
                  if (a.matches('main, aside.side')) break;
                }
              }
              // A check that finds nothing must not pass: each state has what it is about.
              const needs: Record<string, [boolean, string]> = {
                'S-10 lost and news': [
                  tags > 0 && !!document.querySelector('.ndot'),
                  'a LOST tag and .ndot',
                ],
                'S-11 lost': [
                  tags > 0 &&
                    (w < 1280 ||
                      (!!document.querySelector('.ph .avwrap.hasbadge .avtag') &&
                        Math.round(
                          document
                            .querySelector('.ph .avwrap.hasbadge .av')
                            ?.getBoundingClientRect().width ?? 0,
                        ) === 64 &&
                        !!document.querySelector(".app[data-sidebar='expanded'] .side .avwrap"))),
                  w >= 1280 ? 'a LOST tag, a 64 px header badge and sidebar avatars' : 'a LOST tag',
                ],
                'S-33 lost': [tags > 0, 'a LOST tag'],
                'S-11 news elsewhere': [
                  decorations > 0 && !!document.querySelector('.ndot, .sdot'),
                  'a dot',
                ],
                'S-10 remembered': [!!document.querySelector('.halo'), 'a .halo'],
                'S-11 passed away': [!!document.querySelector('.halo'), 'a .halo'],
                'S-33 passed away': [!!document.querySelector('.emhero .halo'), 'an .emhero .halo'],
              };
              const need = needs[id];
              if (need && !need[0]) problems.push(`nothing to check: expected ${need[1]}`);
              return problems;
            },
            { id: screen.id, w: width.w },
          );
        },
        // The other states of both sessions run too (without a check): the states above need their data.
        {
          include: (s) =>
            s.session !== 'none' &&
            // 820 is below the 860 px breakpoint: it has the phone layout, so it runs what 390 runs.
            (s.widths ?? [390, 900, 1280]).includes(width.w === 820 ? 390 : width.w),
        },
      );
    });
  }
}
