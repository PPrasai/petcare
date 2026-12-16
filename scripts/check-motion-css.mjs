#!/usr/bin/env node
// QA-81: the motion CSS lint (SPEC-petcare-004 5.7.6, SPEC-petcare-003 5.12.1 M1-4).
// Reads every *.css under apps/web/src/ (or the files and folders given as arguments) and fails on:
//  - a transitioned property outside TRANSITION_PROPS (`all` included);
//  - a @keyframes property outside KEYFRAME_PROPS;
//  - a duration or delay that is not var(--dur-...), 0s, 0ms or max(var(--dur-...), var(--dur-fade)),
//    or an easing that is not var(--ease-...) or `linear`;
//  - a scale or movement (transform, scale, translate) in an `:active` rule outside
//    `@media (prefers-reduced-motion: no-preference)` (a press never moves under reduced motion);
//  - any animation but `none` on a `::view-transition-group(...)` (the UA would morph the group's size
//    and position from the old box to the new one).
// `none`, `allow-discrete` and declarations inside @starting-style pass. The named EXCEPTIONS are
// matched by selector and value; each has a passing fixture in scripts/fixtures/motion-css/.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = join(fileURLToPath(new URL('.', import.meta.url)), '..');

export const TRANSITION_PROPS = new Set([
  'opacity',
  'transform',
  'translate',
  'scale',
  'color',
  'background-color',
  'border-color',
  'fill',
  'stroke',
  'box-shadow',
  'outline-color',
  'display',
  'overlay',
]);
export const KEYFRAME_PROPS = new Set([
  'opacity',
  'transform',
  'translate',
  'scale',
  'stroke-dashoffset',
]);

/** The named exceptions of SPEC-petcare-004 5.7.6, each matched by selector and value. */
export const EXCEPTIONS = [
  // The sidebar's width (pebble.css, `.app[data-sidebar]`), with its own reduce rule.
  { selector: '.app[data-sidebar]', value: 'grid-template-columns 0.18s ease' },
  // The list page's loading spinner; it stops under reduced motion by its own rule (SPEC-004 §5.7.6 (ESC-018)).
  { selector: '.spin', value: 'spin 0.8s linear infinite' },
];

const ANIMATION_KEYWORDS = new Set([
  'none',
  'normal',
  'reverse',
  'alternate',
  'alternate-reverse',
  'forwards',
  'backwards',
  'both',
  'running',
  'paused',
  'infinite',
]);
const TIME = /^[+-]?(\d+\.?\d*|\.\d+)(ms|s)$/;
const NUMBER = /^[+-]?(\d+\.?\d*|\.\d+)$/;
const DUR_TOKEN = /^var\(\s*--dur-[\w-]+\s*\)$/;
const DUR_MAX = /^max\(\s*var\(\s*--dur-[\w-]+\s*\)\s*,\s*var\(\s*--dur-fade\s*\)\s*\)$/;
const EASE_TOKEN = /^var\(\s*--ease-[\w-]+\s*\)$/;

const squash = (s) => s.replace(/\s+/g, ' ').trim();

/** Splits `text` at top-level occurrences of `sep` (outside parentheses and quotes). */
function splitTop(text, sep) {
  const out = [];
  let depth = 0;
  let quote = '';
  let cur = '';
  for (const c of text) {
    if (quote) {
      if (c === quote) quote = '';
    } else if (c === '"' || c === "'") quote = c;
    else if (c === '(') depth++;
    else if (c === ')') depth--;
    if (!quote && depth === 0 && (sep === ' ' ? /\s/.test(c) : c === sep)) {
      out.push(cur);
      cur = '';
    } else cur += c;
  }
  out.push(cur);
  return out.map((s) => s.trim()).filter(Boolean);
}

/** Blanks comments, keeping newlines, so line numbers stay true. */
const stripComments = (css) => css.replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, ' '));

/**
 * A small CSS reader: yields every declaration with the rule it sits in.
 * `selector` is the nearest enclosing non-at rule; `keyframes` and `starting` say whether an
 * enclosing at-rule is @keyframes or @starting-style.
 */
function* declarations(css) {
  const text = stripComments(css);
  const stack = [];
  let buf = '';
  let line = 1;
  let startLine = 1;
  let depth = 0;
  let quote = '';
  const context = () => ({
    selector: squash([...stack].reverse().find((b) => !b.prelude.startsWith('@'))?.prelude ?? ''),
    keyframes: stack.some((b) => /^@(-\w+-)?keyframes\b/.test(b.prelude)),
    starting: stack.some((b) => b.prelude.startsWith('@starting-style')),
    noPreference: stack.some((b) =>
      /^@media\b.*\(\s*prefers-reduced-motion\s*:\s*no-preference\s*\)/.test(b.prelude),
    ),
  });
  function* flush() {
    const decl = buf.trim();
    buf = '';
    const colon = decl.indexOf(':');
    if (decl && colon > 0) {
      yield {
        prop: decl.slice(0, colon).trim().toLowerCase(),
        value: squash(decl.slice(colon + 1).replace(/\s*!important\s*$/i, '')),
        line: startLine,
        ...context(),
      };
    }
  }
  for (const c of text) {
    if (c === '\n') line++;
    if (quote) {
      buf += c;
      if (c === quote) quote = '';
      continue;
    }
    if (c === '"' || c === "'") {
      quote = c;
    } else if (c === '(') depth++;
    else if (c === ')') depth--;
    else if (depth === 0 && c === '{') {
      stack.push({ prelude: squash(buf) });
      buf = '';
      continue;
    } else if (depth === 0 && (c === ';' || c === '}')) {
      yield* flush();
      if (c === '}') stack.pop();
      continue;
    }
    if (buf.trim() === '' && !/\s/.test(c)) startLine = line;
    buf += c;
  }
  yield* flush();
}

/** One duration or delay token. Returns an error message or ''. */
function checkTime(tok) {
  if (DUR_TOKEN.test(tok) || DUR_MAX.test(tok)) return '';
  if (TIME.test(tok) && parseFloat(tok) === 0) return '';
  return `duration or delay \`${tok}\` is not a var(--dur-...) token`;
}

/** One easing token. */
function checkEase(tok) {
  if (EASE_TOKEN.test(tok) || tok === 'linear') return '';
  return `easing \`${tok}\` is not a var(--ease-...) token or linear`;
}

/** The kind of a `transition` or `animation` shorthand token: 'time', 'ease', 'var' or 'other'. */
function kind(tok) {
  if (TIME.test(tok) || DUR_MAX.test(tok)) return 'time';
  if (DUR_TOKEN.test(tok)) return 'time';
  if (EASE_TOKEN.test(tok) || tok === 'linear') return 'ease';
  if (
    /^(ease|ease-in|ease-out|ease-in-out|step-start|step-end)$|^(steps|cubic-bezier|linear)\(/.test(
      tok,
    )
  )
    return 'ease';
  if (/^(var|calc|max|min|clamp)\(/.test(tok)) return 'var';
  return 'other';
}

function checkTransition(value) {
  if (value === 'none') return [];
  const errors = [];
  for (const item of splitTop(value, ',')) {
    for (const tok of splitTop(item, ' ')) {
      const k = kind(tok);
      if (k === 'time') {
        const e = checkTime(tok);
        if (e) errors.push(e);
      } else if (k === 'ease') {
        const e = checkEase(tok);
        if (e) errors.push(e);
      } else if (k === 'var') errors.push(`\`${tok}\` is not a duration or easing token`);
      else if (tok === 'allow-discrete' || tok === 'normal') continue;
      else if (tok === 'all') errors.push('transition: all is not allowed');
      else if (!TRANSITION_PROPS.has(tok))
        errors.push(`transitioned property \`${tok}\` is not paint-only`);
    }
  }
  return errors;
}

function checkAnimation(value) {
  if (value === 'none') return [];
  const errors = [];
  for (const item of splitTop(value, ',')) {
    for (const tok of splitTop(item, ' ')) {
      const k = kind(tok);
      if (k === 'time') {
        const e = checkTime(tok);
        if (e) errors.push(e);
      } else if (k === 'ease') {
        const e = checkEase(tok);
        if (e) errors.push(e);
      } else if (k === 'var') errors.push(`\`${tok}\` is not a duration or easing token`);
      // Keyframe names, fill modes, directions and iteration counts.
      else if (ANIMATION_KEYWORDS.has(tok) || NUMBER.test(tok) || /^[\w-]+$/.test(tok)) continue;
      else errors.push(`unexpected \`${tok}\` in animation`);
    }
  }
  return errors;
}

const list = (value, check) => splitTop(value, ',').flatMap(check).filter(Boolean);

/** Lints one stylesheet. Returns [{ line, message }]. */
export function lintCss(css) {
  const problems = [];
  for (const d of declarations(css)) {
    if (d.starting) continue;
    if (EXCEPTIONS.some((x) => x.selector === d.selector && x.value === d.value)) continue;
    let errors = [];
    if (d.keyframes) {
      if (d.prop === 'animation-timing-function') errors = list(d.value, checkEase);
      else if (!KEYFRAME_PROPS.has(d.prop))
        errors = [`@keyframes property \`${d.prop}\` is not paint-only`];
    } else if (d.prop === 'transition') errors = checkTransition(d.value);
    else if (d.prop === 'animation') errors = checkAnimation(d.value);
    else if (d.prop === 'transition-property')
      errors = list(d.value, (p) =>
        p === 'none' || TRANSITION_PROPS.has(p)
          ? []
          : [
              p === 'all'
                ? 'transition-property: all is not allowed'
                : `transitioned property \`${p}\` is not paint-only`,
            ],
      );
    else if (/^(transition|animation)-(duration|delay)$/.test(d.prop))
      errors = list(d.value, checkTime);
    else if (/^(transition|animation)-timing-function$/.test(d.prop))
      errors = list(d.value, checkEase);
    if (
      !d.keyframes &&
      !d.noPreference &&
      /^(transform|scale|translate|rotate)$/.test(d.prop) &&
      d.value !== 'none' &&
      /:active\b/.test(d.selector)
    )
      errors.push(
        `\`${d.prop}\` in an :active rule must sit under prefers-reduced-motion: no-preference`,
      );
    if (
      !d.keyframes &&
      /::view-transition-group\(/.test(d.selector) &&
      /^animation(-name)?$/.test(d.prop) &&
      d.value !== 'none'
    )
      errors.push(
        'a ::view-transition-group must have `animation: none`, or it morphs size and position',
      );
    for (const message of errors)
      problems.push({
        line: d.line,
        message: `${message} (in \`${d.selector || '@'}\`: ${d.prop}: ${d.value})`,
      });
  }
  return problems;
}

const cssFiles = (path) => {
  if (!statSync(path).isDirectory()) return [path];
  return readdirSync(path).flatMap((name) => {
    const p = join(path, name);
    return statSync(p).isDirectory() ? cssFiles(p) : name.endsWith('.css') ? [p] : [];
  });
};

/** Lints each file; returns "file:line message" strings. */
export function lintFiles(paths) {
  return paths.flatMap((file) =>
    lintCss(readFileSync(file, 'utf8')).map(
      (p) => `${relative(process.cwd(), file) || file}:${p.line} ${p.message}`,
    ),
  );
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args = process.argv.slice(2);
  const files = (args.length ? args : [join(root, 'apps', 'web', 'src')]).flatMap(cssFiles);
  const errors = lintFiles(files);
  if (errors.length) {
    console.error(`motion CSS lint (QA-81) failed:\n${errors.join('\n')}`);
    process.exit(1);
  }
  console.log(`motion CSS lint ok (${files.length} file${files.length === 1 ? '' : 's'})`);
}
