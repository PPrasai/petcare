#!/usr/bin/env node
// QA-38: every message key used in apps/web/src exists in i18n/en.ts, and every key in en.ts is
// used. "Used" means a string literal equal to the key, or a template literal whose static prefix
// (up to the first ${...}) is a dotted prefix of the key, such as `pets.species.${id}`.
// Comments are skipped, so a key that is only mentioned in a comment does not count.
// Plurals (SPEC-petcare-003 5.9.6): `tn('base'` counts as using `base.one` and `base.other`, and
// fails when either is missing. A value with a `{count}` or `{n}` placeholder must belong to a
// `.one` / `.other` child of a `tn` base, or its key must be listed in ONE_FORM with a reason.
// A ONE_FORM key that is missing from en.ts, or whose text has no `{count}` or `{n}`, is stale and fails.
// `--root <dir>` checks another tree (apps/web/src under it); the self-test uses it for fixtures.
// On such a tree ONE_FORM is empty unless `--one-form a.b,c.d` lists keys for it.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const rootArg = process.argv.indexOf('--root');
const root =
  rootArg > 0
    ? process.argv[rootArg + 1]
    : join(fileURLToPath(new URL('.', import.meta.url)), '..');
const src = join(root, 'apps', 'web', 'src');
const catalogue = join(src, 'i18n', 'en.ts');

const flag = (name) => {
  const at = process.argv.indexOf(name);
  return at > 0 ? process.argv[at + 1] : undefined;
};

/** Keys whose text carries a count but reads the same at 1 (SPEC-petcare-003 5.9.6). */
const REPO_ONE_FORM = {
  // No word that changes at 1.
  'home.more': 'no word that changes at 1: "+{count} more"',
  'picker.more': 'no word that changes at 1: "+{count} more"',
  'home.rememberedCount': 'no word that changes at 1: the bare number',
  'home.archivedCount': 'no word that changes at 1: "{count} archived"',
  'settings.data.pendingHint': 'no word that changes at 1: "{when}, {count} waiting to upload"',
  'conflict.history': 'no word that changes at 1: "Reviewed ({count})"',
  'measure.historyHint': 'no word that changes at 1: "{count} on record"',
  'nav.overdueCount': 'no word that changes at 1: "{n} overdue"',
  // A unit that reads the same at 1.
  'time.minutes': 'a unit that reads the same at 1: "{count} min ago"',
  'time.hours': 'a unit that reads the same at 1: "{count} h ago"',
  'pet.age.months': 'a unit that reads the same at 1: "1 mo" reads right',
  'log.walk.minutes': 'a unit that reads the same at 1: "{count} min"',
  'activity.walk': 'a unit that reads the same at 1: "Walk, {count} min"',
  'log.walk.toast': 'an adjective, singular at every count: "a {count} minute walk"',
  // Ordinals.
  'schedule.timeN': 'an ordinal: "Time {n}"',
  'schedule.removeTime': 'an ordinal: "Remove time {n}"',
  'wizard.stepOf': 'an ordinal: "Step {n} of 3"',
};

const ONE_FORM =
  rootArg > 0
    ? Object.fromEntries(
        (flag('--one-form')?.split(',') ?? []).filter(Boolean).map((k) => [k, 'fixture']),
      )
    : REPO_ONE_FORM;

const sourceFiles = (dir) =>
  readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return sourceFiles(path);
    return /\.(ts|tsx)$/.test(name) && !/\.test\.(ts|tsx)$/.test(name) && !name.endsWith('.d.ts')
      ? [path]
      : [];
  });

/** Reads code from `i`; stops after the `}` that closes a template expression when `inTemplate`. */
function scanCode(text, i, inTemplate, out) {
  let depth = 0;
  while (i < text.length) {
    const c = text[i];
    const next = text[i + 1];
    if (c === '/' && next === '/') {
      while (i < text.length && text[i] !== '\n') i++;
    } else if (c === '/' && next === '*') {
      const end = text.indexOf('*/', i + 2);
      i = end < 0 ? text.length : end + 2;
    } else if (c === "'" || c === '"') {
      let j = i + 1;
      while (j < text.length && text[j] !== c && text[j] !== '\n') j += text[j] === '\\' ? 2 : 1;
      out.push({ quote: c, body: text.slice(i + 1, j), at: i });
      i = j + 1;
    } else if (c === '`') {
      i = scanTemplate(text, i + 1, out);
    } else {
      if (c === '{') depth++;
      else if (c === '}') {
        if (inTemplate && depth === 0) return i + 1;
        depth--;
      }
      i++;
    }
  }
  return i;
}

function scanTemplate(text, i, out) {
  const at = i - 1;
  let body = '';
  let prefix = null;
  while (i < text.length && text[i] !== '`') {
    if (text[i] === '\\') {
      body += text.slice(i, i + 2);
      i += 2;
    } else if (text[i] === '$' && text[i + 1] === '{') {
      prefix ??= body;
      i = scanCode(text, i + 2, true, out);
    } else {
      body += text[i++];
    }
  }
  out.push({ quote: '`', body, prefix, at });
  return i + 1;
}

const catalogueText = readFileSync(catalogue, 'utf8');
const keys = new Set([...catalogueText.matchAll(/^\s*'([^']+)':/gm)].map((m) => m[1]));
const values = new Map(
  [...catalogueText.matchAll(/^\s*'([^']+)':\s*(?:'((?:[^'\\]|\\.)*)'|"([^"]*)")/gm)].map((m) => [
    m[1],
    m[2] ?? m[3],
  ]),
);

const exact = new Set();
const prefixes = new Set();
const called = []; // [file, key] for t('literal') calls, to report keys that do not exist
const tnBases = new Set(); // bases passed to tn('literal'

for (const file of sourceFiles(src)) {
  if (file === catalogue) continue;
  const text = readFileSync(file, 'utf8');
  const literals = [];
  scanCode(text, 0, false, literals);
  for (const { quote, body, prefix, at } of literals) {
    if (quote === '`') {
      if (prefix && /^[a-z][A-Za-z0-9]*(\.[A-Za-z0-9]+)*\.$/.test(prefix)) prefixes.add(prefix);
      continue;
    }
    if (/^[a-z][A-Za-z0-9]*(\.[A-Za-z0-9]+)+$/.test(body)) exact.add(body);
    if (/\btn\(\s*$/.test(text.slice(Math.max(0, at - 16), at))) {
      tnBases.add(body);
      exact.add(`${body}.one`);
      exact.add(`${body}.other`);
    }
    if (/\bt\(\s*$/.test(text.slice(Math.max(0, at - 6), at))) called.push([file, body]);
  }
}

const used = (key) => exact.has(key) || [...prefixes].some((p) => key.startsWith(p));
const missing = called.filter(([, key]) => !keys.has(key));
const unused = [...keys].filter((key) => !used(key));
const pluralGaps = [...tnBases].flatMap((base) =>
  ['one', 'other'].filter((form) => !keys.has(`${base}.${form}`)).map((form) => `${base}.${form}`),
);
const unruled = [...values]
  .filter(([, text]) => /\{(count|n)\}/.test(text))
  .map(([key]) => key)
  .filter((key) => {
    if (key in ONE_FORM) return false;
    const m = /^(.*)\.(one|other)$/.exec(key);
    return !(m && tnBases.has(m[1]));
  });
const staleOneForm = Object.keys(ONE_FORM).filter(
  (key) => !/\{(count|n)\}/.test(values.get(key) ?? ''),
);
const orphanPrefixes = [...prefixes].filter((p) => ![...keys].some((key) => key.startsWith(p)));

if (missing.length || unused.length || pluralGaps.length || unruled.length || staleOneForm.length) {
  for (const [file, key] of missing) console.error(`missing key ${key} (${relative(root, file)})`);
  for (const key of unused) console.error(`unused key ${key}`);
  for (const key of pluralGaps) console.error(`tn base lacks a form: missing key ${key}`);
  for (const key of unruled) {
    console.error(`count value outside the plural rule: ${key} (use tn() or add it to ONE_FORM)`);
  }
  for (const key of staleOneForm) {
    console.error(`stale ONE_FORM entry: ${key} is missing from en.ts or has no {count} or {n}`);
  }
  console.error(
    `\ni18n check failed: ${missing.length} missing, ${unused.length} unused, ` +
      `${pluralGaps.length} plural form gaps, ${unruled.length} count values outside the rule, ${staleOneForm.length} stale ONE_FORM entries`,
  );
  process.exit(1);
}
if (orphanPrefixes.length) {
  // A template such as `data.${x}` that is not a message at all is fine; list it for review only.
  console.log(`note: template prefixes with no keys: ${orphanPrefixes.join(', ')}`);
}
console.log(`i18n check passed: ${keys.size} keys, all used, none missing`);
