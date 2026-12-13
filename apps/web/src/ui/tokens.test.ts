import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// QA-24: every declared text/background, pill and control-border token pair, in light and dark,
// through the WCAG luminance formula.
const css = readFileSync(new URL('./tokens.css', import.meta.url), 'utf8');

type Tokens = Record<string, string>;

/** The body of the first rule whose selector contains `selector`. */
function body(selector: string): string {
  const start = css.indexOf(selector);
  if (start < 0) throw new Error(`no ${selector} rule`);
  const open = css.indexOf('{', start);
  const close = css.indexOf('}', open);
  return css.slice(open + 1, close);
}

/** Every declaration in a rule: custom properties and `color-scheme`, as written. */
function rawDeclared(selector: string): Tokens {
  const out: Tokens = {};
  for (const m of body(selector).matchAll(/(--[\w-]+|color-scheme)\s*:\s*([^;]+);/g)) {
    out[m[1] ?? ''] = (m[2] ?? '').trim();
  }
  return out;
}

/** The custom properties declared in the first rule whose selector contains `selector`, hex values only. */
function declared(selector: string): Tokens {
  const out: Tokens = {};
  for (const m of body(selector).matchAll(/--([\w-]+):\s*(#[0-9a-fA-F]{6})\s*;/g)) {
    out[m[1] ?? ''] = (m[2] ?? '').toLowerCase();
  }
  return out;
}

const light = declared(':root {');
const dark = declared(":root[data-theme='dark']");
const dawn = declared(":root[data-theme='dawn']");
const dusk = declared(":root[data-theme='dusk']");
const darkAuto = declared(':root:not([data-theme])');

type Rgb = [number, number, number];
const rgb = (hex: string): Rgb => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)) as Rgb;
const channel = (v: number) => {
  const s = v / 255;
  return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
};
const luminance = ([r, g, b]: Rgb) =>
  0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
const ratio = (a: Rgb, b: Rgb) => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return ((hi ?? 0) + 0.05) / ((lo ?? 0) + 0.05);
};
/** HLS hue in degrees. */
function hue(hex: string): number {
  const [r, g, b] = rgb(hex).map((v) => v / 255) as Rgb;
  const max = Math.max(r, g, b);
  const d = max - Math.min(r, g, b);
  if (d === 0) return 0;
  const h = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return (h * 60 + 360) % 360;
}
const hueGap = (a: number, b: number) => Math.min(Math.abs(a - b), 360 - Math.abs(a - b));
/** color-mix(in srgb, fg pct%, bg), as the pills and tags use it. */
const mix = (fg: Rgb, bg: Rgb, pct: number): Rgb =>
  fg.map((v, i) => v * pct + (bg[i] ?? 0) * (1 - pct)) as Rgb;

const THEMES = [
  ['light', light],
  ['dark', dark],
  ['dawn', dawn],
  ['dusk', dusk],
] as const;

type Colour = (key: string) => Rgb;
type Pair = { name: string; min: number; measure: (c: Colour) => number };
const plain = (fg: string, bg: string, min: number): Pair => ({
  name: `${fg} on ${bg} is at least ${min}:1`,
  min,
  measure: (c) => ratio(c(fg), c(bg)),
});

// The one list of pairs: [foreground, background, minimum ratio] and the tints and pills below.
const PAIRS: Pair[] = [
  ...(
    [
      ['ink', 'bg', 4.5],
      ['ink', 'surface', 4.5],
      ['muted', 'bg', 4.5],
      ['muted', 'surface', 4.5],
      ['accent', 'bg', 4.5],
      ['accent', 'surface', 4.5],
      // SPEC-petcare-004 5.7.4: the picker's active option and its "+ Add new" text.
      ['ink', 'sunk', 4.5],
      ['on-accent', 'accent', 4.5],
      ['ok', 'surface', 4.5],
      ['warn', 'surface', 4.5],
      ['bad', 'surface', 4.5],
      ['bad', 'bg', 4.5],
      // DIS-petcare-015 (SPEC-petcare-004 5.7.1): the LOST tag (surface on bad, measured against the
      // solid token although the tag is 88% over the photo) and p.news (accent on surface, above).
      ['surface', 'bad', 4.5],
    ] as [string, string, number][]
  ).map(([fg, bg, min]) => plain(fg, bg, min)),
  // P1-4.5: .pill.new (accent on its 14% tint) is the 'accent' case of the loop below.
  ...['ok', 'warn', 'bad', 'accent'].map((tone): Pair => ({
    name: `${tone} text on its 14% pill tint is at least 4.5:1`,
    min: 4.5,
    measure: (c) => ratio(c(tone), mix(c(tone), c('surface'), 0.14)),
  })),
  {
    name: 'ink on the accent tags and active nav tint is at least 4.5:1 (ink)',
    min: 4.5,
    measure: (c) => ratio(c('ink'), mix(c('accent'), c('surface'), 0.12)),
  },
  {
    name: 'ink on the accent tags and active nav tint is at least 4.5:1 (accent)',
    min: 4.5,
    measure: (c) => ratio(c('accent'), mix(c('accent'), c('surface'), 0.12)),
  },
  {
    name: 'muted on the sunk surface (hover rows, segmented track, viewer ground) is at least 4.5:1',
    min: 4.5,
    measure: (c) => ratio(c('muted'), c('sunk')),
  },
  {
    name: 'the overdue count badge (warn on a 12% warn tint) is at least 4.5:1',
    min: 4.5,
    measure: (c) => ratio(c('warn'), mix(c('warn'), c('surface'), 0.12)),
  },
  {
    name: 'the sign-in side panel (muted on a 5% accent tint over bg) is at least 4.5:1',
    min: 4.5,
    measure: (c) => ratio(c('muted'), mix(c('accent'), c('bg'), 0.05)),
  },
  {
    name: 'the Lost pill (bad on its 14% bad tint, as .pill.overdue) is at least 4.5:1',
    min: 4.5,
    measure: (c) => ratio(c('bad'), mix(c('bad'), c('surface'), 0.14)),
  },
  {
    name: 'ink on the alert tint is at least 4.5:1',
    min: 4.5,
    measure: (c) => ratio(c('ink'), mix(c('bad'), c('surface'), 0.12)),
  },
  ...['bg', 'surface'].map((bg): Pair => ({
    name: `control borders (line-strong) on ${bg} are at least 3:1`,
    min: 3,
    measure: (c) => ratio(c('line-strong'), c(bg)),
  })),
  {
    name: 'the switch track (line-strong) against its knob (surface) is at least 3:1',
    min: 3,
    measure: (c) => ratio(c('line-strong'), c('surface')),
  },
  {
    name: 'the focus ring (accent) on bg is at least 3:1',
    min: 3,
    measure: (c) => ratio(c('accent'), c('bg')),
  },
  // SPEC-petcare-004 5.3.1 (DEF-061): the halo stroke, warn on bg and warn at 90% over surface.
  {
    name: 'the halo stroke (warn) on bg is at least 3:1',
    min: 3,
    measure: (c) => ratio(c('warn'), c('bg')),
  },
  {
    name: 'the halo stroke (warn at 90% over surface) is at least 3:1',
    min: 3,
    measure: (c) => ratio(mix(c('warn'), c('surface'), 0.9), c('surface')),
  },
];

const colourOf =
  (name: string, tokens: Tokens): Colour =>
  (key) => {
    const hex = tokens[key];
    if (!hex) throw new Error(`token --${key} missing in ${name}`);
    return rgb(hex);
  };

// QA-24 (amended, SPEC-petcare-004 5.3.1): the same pair list runs in all four themes.
describe('QA-24 theme list', () => {
  it('QA-24: every listed pair meets its contrast minimum in light, dark, dawn and dusk', () => {
    expect(THEMES.map(([name]) => name)).toEqual(['light', 'dark', 'dawn', 'dusk']);
    for (const [name, tokens] of THEMES) {
      expect(
        Object.keys(tokens).length,
        `${name} declares its hex colour tokens (scrim is rgba)`,
      ).toBe(12);
      const c = colourOf(name, tokens);
      for (const pair of PAIRS) {
        expect(pair.measure(c), `${name}: ${pair.name}`).toBeGreaterThanOrEqual(pair.min);
      }
    }
  });
});

for (const [name, tokens] of THEMES) {
  describe(`${name} theme`, () => {
    const c = colourOf(name, tokens);
    for (const pair of PAIRS) {
      it(pair.name, () => {
        expect(pair.measure(c)).toBeGreaterThanOrEqual(pair.min);
      });
    }
  });
}

const LAYOUT_KEYS = ['--r', '--sbw', '--fd', '--fb'];
const GLOW = (colour: string, pct: number) =>
  `0 0 3px 1px color-mix(in srgb, ${colour} ${pct}%, transparent)`;

describe('theme blocks', () => {
  const darkRaw = rawDeclared(":root[data-theme='dark']");
  it("T1-1: dawn and dusk declare exactly the dark block's keys and no layout key, keep the status hues within 10 degrees of light, and set the halo glow", () => {
    for (const sel of [":root[data-theme='dawn']", ":root[data-theme='dusk']"]) {
      const raw = rawDeclared(sel);
      expect(Object.keys(raw).sort(), sel).toEqual(Object.keys(darkRaw).sort());
      expect(Object.keys(raw)).toHaveLength(15);
      for (const key of LAYOUT_KEYS) expect(raw, sel).not.toHaveProperty(key);
    }
    for (const [name, tokens] of [
      ['dark', dark],
      ['dawn', dawn],
      ['dusk', dusk],
    ] as const) {
      for (const key of ['bad', 'ok', 'warn', 'accent']) {
        const diff = hueGap(hue(tokens[key] ?? ''), hue(light[key] ?? ''));
        expect(
          diff,
          `--${key} in ${name} is ${diff.toFixed(1)} degrees from light`,
        ).toBeLessThanOrEqual(10);
      }
    }
    expect(rawDeclared(":root[data-theme='dawn']")['--halo-glow']).toBe(GLOW('#b86f0a', 40));
    expect(rawDeclared(":root[data-theme='dusk']")['--halo-glow']).toBe(GLOW('#f5c870', 75));
    expect(rawDeclared(":root[data-theme='dawn']")['color-scheme']).toBe('light');
    expect(rawDeclared(":root[data-theme='dusk']")['color-scheme']).toBe('dark');
  });
  it('the prefers-dark block is scoped to a page with no data-theme and sits in a media query', () => {
    expect(css).toMatch(
      /@media \(prefers-color-scheme: dark\) \{\s*:root:not\(\[data-theme\]\) \{/,
    );
    expect(rawDeclared(':root:not([data-theme])')).toEqual(darkRaw);
  });
  it('the dawn and dusk blocks follow the dark block, in that order', () => {
    const at = (s: string) => css.indexOf(s);
    expect(at(":root[data-theme='dawn']")).toBeGreaterThan(at(":root[data-theme='dark']"));
    expect(at(":root[data-theme='dusk']")).toBeGreaterThan(at(":root[data-theme='dawn']"));
  });
  it('dawn and dusk carry the 5.3.1 table colours', () => {
    expect(dawn).toMatchObject({
      bg: '#f7e6cc',
      surface: '#fdf5e9',
      sunk: '#f0dcbe',
      line: '#ead6b8',
      'line-strong': '#8a7860',
      ink: '#2a2017',
      muted: '#685a49',
      accent: '#3a55a3',
      'on-accent': '#ffffff',
      ok: '#26683f',
      warn: '#85520c',
      bad: '#ab302a',
    });
    expect(dusk).toMatchObject({
      bg: '#152039',
      surface: '#1c2949',
      sunk: '#111a30',
      line: '#2c3a63',
      'line-strong': '#7284b0',
      ink: '#e9edf7',
      muted: '#a3adc8',
      accent: '#9cb4f7',
      'on-accent': '#0e1426',
      ok: '#6cc895',
      warn: '#e8b25e',
      bad: '#f48b82',
    });
    expect(rawDeclared(":root[data-theme='dawn']")['--scrim']).toBe('rgba(42, 32, 23, 0.36)');
    expect(rawDeclared(":root[data-theme='dusk']")['--scrim']).toBe('rgba(4, 8, 20, 0.55)');
  });
  it('the prefers-color-scheme dark block matches the explicit dark theme', () => {
    expect(darkAuto).toEqual(dark);
  });
  it('declares the same tokens in both themes', () => {
    for (const key of Object.keys(dark)) expect(light).toHaveProperty(key);
  });
});

// P1-4.5 (SPEC-petcare-004 5.7.2): the halo glow is a token in every theme block.
describe('--halo-glow', () => {
  /** The value of --halo-glow in the rule that starts at `selector`, or undefined. */
  function glow(selector: string): string | undefined {
    const start = css.indexOf(selector);
    const open = css.indexOf('{', start);
    const close = css.indexOf('}', open);
    return css
      .slice(open + 1, close)
      .match(/--halo-glow:\s*([^;]+);/)?.[1]
      ?.trim();
  }
  const lightGlow = glow(':root {');
  const darkGlow = glow(":root[data-theme='dark']");
  const autoGlow = glow(':root:not([data-theme])');
  it('is declared in :root, the prefers-dark block and the dark theme', () => {
    expect(lightGlow).toMatch(/^0 0 3px 1px color-mix\(in srgb, var\(--warn\) 40%, transparent\)$/);
    expect(darkGlow).toMatch(/^0 0 3px 1px color-mix\(in srgb, var\(--warn\) 75%, transparent\)$/);
    expect(autoGlow).toBeDefined();
  });
  it('has the same value in the prefers-dark block as in the dark theme', () => {
    expect(autoGlow).toBe(darkGlow);
  });
});

// PR 4 M1-5 (SPEC-petcare-004 5.7.6 "Tokens" and "Reduced motion"): the motion tokens.
describe('motion tokens', () => {
  const REDUCE = '@media (prefers-reduced-motion: reduce)';
  const SUPPORTS = '@supports (transition-timing-function: linear(0, 1))';
  const reduceAt = css.indexOf(REDUCE);
  const supportsAt = css.indexOf(SUPPORTS);
  /** Every declaration of `key` in the file, with the index it starts at. */
  const decls = (key: string) =>
    [...css.matchAll(new RegExp(String.raw`${key}\s*:\s*([^;]+);`, 'g'))].map((m) => ({
      at: m.index ?? -1,
      value: (m[1] ?? '').trim(),
    }));
  const firstRoot = rawDeclared(':root {');
  const VALUES: Record<string, string> = {
    '--dur-1': '90ms',
    '--dur-2': '160ms',
    '--dur-3': '240ms',
    '--dur-4': '280ms',
    '--dur-fade': '120ms',
    '--ease-out': 'cubic-bezier(0.2, 0.8, 0.2, 1)',
    '--ease-in': 'cubic-bezier(0.4, 0, 1, 1)',
  };
  const norm = (v: string) => v.replace(/(^|[^\d])\./g, '$10.').replace(/\s+/g, ' ');

  it('M1-5: motion tokens are declared once, zeroed under reduce, and absent from every theme block', () => {
    // Each key once in the file outside the reduce block, in the first :root block.
    for (const [key, value] of Object.entries(VALUES)) {
      const outside = decls(key).filter((d) => d.at < reduceAt);
      expect(outside, key).toHaveLength(1);
      expect(norm(firstRoot[key] ?? ''), key).toBe(value);
    }
    expect(decls('--dur-theme').filter((d) => d.at < reduceAt)).toHaveLength(1);
    expect(firstRoot['--dur-theme']).toBe('400ms');
    // --ease-spring: var(--ease-out) in the first :root and once more in the one @supports block.
    expect(firstRoot['--ease-spring']).toBe('var(--ease-out)');
    const spring = decls('--ease-spring');
    expect(spring).toHaveLength(2);
    expect(spring[1]?.value).toMatch(/^linear\(.+\)$/);
    expect(css.split(SUPPORTS)).toHaveLength(2);
    expect(spring[1]?.at).toBeGreaterThan(supportsAt);
    // The reduce block (the last in the file) zeroes --dur-1..4 and --dur-theme, and leaves --dur-fade.
    expect(reduceAt).toBeGreaterThan(css.lastIndexOf(":root[data-theme='dusk']"));
    expect(css.split(REDUCE)).toHaveLength(2);
    const reduced = decls(String.raw`--dur-[\w-]+`).filter((d) => d.at > reduceAt);
    expect(reduced).toHaveLength(5);
    for (const d of reduced) expect(d.value).toBe('0ms');
    expect(css.slice(reduceAt)).not.toContain('--dur-fade');
    // No theme block declares a motion key.
    for (const sel of [
      ':root:not([data-theme])',
      ":root[data-theme='dark']",
      ":root[data-theme='dawn']",
      ":root[data-theme='dusk']",
    ]) {
      for (const key of Object.keys(rawDeclared(sel)))
        expect(key, sel).not.toMatch(/^--(dur|ease)-/);
    }
  });
});
