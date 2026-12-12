import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import vm from 'node:vm';
import { describe, expect, it } from 'vitest';
import { resolveTheme, THEME_BG, type Look, type ThemeMode } from './theme-schedule';

// SPEC-petcare-003 5.11.3 T2-1, T2-2 (QA-71): the boot script is the plain-ES2017 twin of resolveTheme.
const web = resolve(__dirname, '../..');
const bootSource = readFileSync(resolve(web, 'public/theme-boot.js'), 'utf8');
const MODES: ThemeMode[] = ['time', 'system', 'light', 'dawn', 'dusk', 'dark'];

interface Run {
  theme: string | undefined;
  metas: string[];
}

/** Runs the boot script with the page's globals stubbed. `storage` undefined = absent, 'throw' = unreadable. */
function boot(opts: {
  storage?: string | undefined;
  hour: number;
  minute?: number;
  dark?: boolean;
  matchMedia?: 'throw';
}): Run {
  const metas = [{ content: '#f2f1ef' }, { content: '#14161c' }];
  const root: { dataset: Record<string, string> } = { dataset: {} };
  const RealDate = Date;
  class FixedDate extends RealDate {
    constructor() {
      super(2026, 5, 15, opts.hour, opts.minute ?? 0, 0);
    }
  }
  const sandbox = {
    Date: FixedDate,
    localStorage: {
      getItem: (key: string) => {
        if (opts.storage === 'throw') throw new Error('denied');
        return key === 'petcare-theme' && opts.storage !== undefined ? opts.storage : null;
      },
    },
    matchMedia: (query: string) => {
      if (opts.matchMedia === 'throw') throw new Error('no matchMedia');
      return { matches: query.includes('dark') && !!opts.dark };
    },
    document: {
      documentElement: root,
      querySelectorAll: (sel: string) => (sel === 'meta[name="theme-color"]' ? metas : []),
    },
  };
  vm.runInNewContext(bootSource, sandbox);
  return { theme: root.dataset.theme, metas: metas.map((m) => m.content) };
}

describe('theme-boot.js', () => {
  it("T2-1: the boot script gives resolveTheme's look for 96 quarter-hours, six modes and two schemes, and THEME_BG equals each block's --bg", () => {
    for (const mode of MODES) {
      for (const dark of [false, true]) {
        for (let q = 0; q < 96; q++) {
          const hour = Math.floor(q / 4);
          const minute = (q % 4) * 15;
          const want = resolveTheme(mode, new Date(2026, 5, 15, hour, minute), dark);
          const got = boot({ storage: mode, hour, minute, dark });
          expect(got.theme, `${mode} dark=${dark} ${hour}:${minute}`).toBe(want);
          expect(got.metas, `${mode} metas`).toEqual([THEME_BG[want], THEME_BG[want]]);
        }
      }
    }
    const css = readFileSync(resolve(web, 'src/ui/tokens.css'), 'utf8');
    const bgOf = (block: string) => /--bg:\s*(#[0-9a-fA-F]{6})\s*;/.exec(block)?.[1];
    const found: Partial<Record<Look, string | undefined>> = {
      light: bgOf(/(?:^|\n):root\s*\{([^}]*)\}/.exec(css)?.[1] ?? ''),
    };
    for (const look of ['dark', 'dawn', 'dusk'] as const) {
      found[look] = bgOf(
        new RegExp(`:root\\[data-theme='${look}'\\]\\s*\\{([^}]*)\\}`).exec(css)?.[1] ?? '',
      );
    }
    for (const look of ['light', 'dawn', 'dusk', 'dark'] as const) {
      expect(THEME_BG[look].toLowerCase(), look).toBe(found[look]?.toLowerCase());
    }
  });

  it("an unknown, absent or throwing storage gives time's look", () => {
    for (const hour of [3, 6, 12, 18, 22]) {
      const want = resolveTheme('time', new Date(2026, 5, 15, hour), true);
      for (const storage of [undefined, '', 'sepia', 'Dusk', 'throw'] as const) {
        const got = boot({ storage, hour, dark: true });
        expect(got.theme, `${String(storage)} at ${hour}`).toBe(want);
        expect(got.metas).toEqual([THEME_BG[want], THEME_BG[want]]);
      }
    }
  });

  it('any error sets nothing', () => {
    const got = boot({ storage: 'system', hour: 12, matchMedia: 'throw' });
    expect(got.theme).toBeUndefined();
    expect(got.metas).toEqual(['#f2f1ef', '#14161c']);
  });

  it('T2-2: index.html loads /theme-boot.js as a classic script in head after both metas and before the module, and the file is under 1024 bytes', () => {
    const html = readFileSync(resolve(web, 'index.html'), 'utf8');
    const tag = '<script src="/theme-boot.js"></script>';
    expect(html.split(tag).length - 1).toBe(1);
    const at = html.indexOf(tag);
    const headEnd = html.indexOf('</head>');
    const metas = [...html.matchAll(/<meta\s+name="theme-color"/g)].map((m) => m.index ?? -1);
    expect(metas).toHaveLength(2);
    expect(at).toBeGreaterThan(Math.max(...metas));
    expect(at).toBeLessThan(headEnd);
    expect(at).toBeLessThan(html.indexOf('type="module"'));
    // No type, async or defer on it; no inline script touches the theme.
    expect(/<script[^>]*(type|async|defer)[^>]*theme-boot/i.test(html)).toBe(false);
    const inline = [...html.matchAll(/<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/g)];
    for (const [, body] of inline)
      expect(body).not.toMatch(/data-theme|dataset\.theme|petcare-theme|theme-color/);
    expect(Buffer.byteLength(bootSource)).toBeLessThan(1024);
  });
});
