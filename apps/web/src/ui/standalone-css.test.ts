import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

// QA-62 (SPEC-petcare-003 5.9.5, P1-5.3; SPEC-petcare-004 5.7.3): the installed app has no long-press
// text selection or touch callout, except in fields and copyable values. The CSS is read as text.
const css = readFileSync(fileURLToPath(new URL('./pebble.css', import.meta.url)), 'utf8');

/** The body of the `{ ... }` that opens at `start` (the index of its `{`). */
function block(source: string, start: number): string {
  let depth = 0;
  for (let i = start; i < source.length; i += 1) {
    if (source[i] === '{') depth += 1;
    if (source[i] === '}' && --depth === 0) return source.slice(start + 1, i);
  }
  throw new Error('unbalanced braces');
}

const QUERY = /@media\s*\(\s*display-mode\s*:\s*standalone\s*\)\s*\{/g;
const at = [...css.matchAll(QUERY)];

describe('the standalone block of pebble.css', () => {
  it('is there exactly once', () => {
    expect(at).toHaveLength(1);
  });

  const inner = at[0] ? block(css, (at[0].index ?? 0) + at[0][0].length - 1) : '';
  /** The declarations of the rule whose selector list is `selector` (whitespace-insensitive). */
  const rule = (selector: string): string | undefined => {
    const squash = (x: string) => x.replace(/\s+/g, ' ').trim();
    for (const m of inner.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
      if (squash(m[1] ?? '') === selector) return squash(m[2] ?? '');
    }
    return undefined;
  };

  it('turns off selection and the touch callout on body', () => {
    const body = rule('body');
    expect(body).toContain('user-select: none');
    expect(body).toContain('-webkit-user-select: none');
    expect(body).toContain('-webkit-touch-callout: none');
  });

  it('turns off image drag', () => {
    expect(rule('img')).toContain('-webkit-user-drag: none');
  });

  it('gives selection and the callout back to fields and copyable values', () => {
    const back = rule('input, textarea, [contenteditable], code, [data-copyable]');
    expect(back).toBeDefined();
    expect(back).toContain('user-select: text');
    expect(back).toContain('-webkit-touch-callout: default');
  });

  it('puts nothing else under the query', () => {
    const selectors = [...inner.matchAll(/([^{}]+)\{/g)].map((m) =>
      (m[1] ?? '').replace(/\s+/g, ' ').trim(),
    );
    expect(selectors).toEqual([
      'body',
      'img',
      'input, textarea, [contenteditable], code, [data-copyable]',
    ]);
  });
});
