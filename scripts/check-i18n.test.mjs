// node --test scripts/check-i18n.test.mjs (SPEC-petcare-003 5.9.6, P1-6.2)
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const script = fileURLToPath(new URL('./check-i18n.mjs', import.meta.url));

/** Builds a tree with one catalogue and one source file, and runs the check on it. */
function run(catalogue, source, extraArgs = []) {
  const root = mkdtempSync(join(tmpdir(), 'i18n-'));
  const src = join(root, 'apps', 'web', 'src');
  mkdirSync(join(src, 'i18n'), { recursive: true });
  const lines = Object.entries(catalogue).map(([k, v]) => `  '${k}': '${v}',`);
  writeFileSync(join(src, 'i18n', 'en.ts'), `export const en = {\n${lines.join('\n')}\n};\n`);
  writeFileSync(join(src, 'use.ts'), source);
  return spawnSync(process.execPath, [script, '--root', root, ...extraArgs], { encoding: 'utf8' });
}

test('passes on a complete plural pair used with tn', () => {
  const r = run({ 'x.days.one': '1 day', 'x.days.other': '{count} days' }, "tn('x.days', 2);");
  assert.equal(r.status, 0, r.stderr);
});

test('fails when a tn base lacks the one form', () => {
  const r = run({ 'x.days.other': '{count} days' }, "tn('x.days', 2);");
  assert.notEqual(r.status, 0);
  assert.match(r.stderr, /tn base lacks a form: missing key x\.days\.one/);
});

test('fails when a tn base lacks the other form', () => {
  const r = run({ 'x.days.one': '1 day' }, "tn('x.days', 2);");
  assert.notEqual(r.status, 0);
  assert.match(r.stderr, /tn base lacks a form: missing key x\.days\.other/);
});

test('fails on a ONE_FORM key that is not in en.ts', () => {
  const r = run({ 'x.items': 'Items' }, "t('x.items');", ['--one-form', 'x.gone']);
  assert.notEqual(r.status, 0);
  assert.match(r.stderr, /stale ONE_FORM entry: x\.gone/);
});

test('fails on a ONE_FORM key whose text has no count', () => {
  const r = run({ 'x.items': 'Items' }, "t('x.items');", ['--one-form', 'x.items']);
  assert.notEqual(r.status, 0);
  assert.match(r.stderr, /stale ONE_FORM entry: x\.items/);
});

test('passes on a ONE_FORM key that still carries a count', () => {
  const r = run({ 'x.items': '{count} items' }, "t('x.items');", ['--one-form', 'x.items']);
  assert.equal(r.status, 0, r.stderr);
});

test('passes picker.more "+{count} more" as a ONE_FORM key (S3-6)', () => {
  const r = run({ 'picker.more': '+{count} more' }, "t('picker.more');", [
    '--one-form',
    'picker.more',
  ]);
  assert.equal(r.status, 0, r.stderr);
});

test('fails picker.more "+{count} more" when it is not a ONE_FORM key', () => {
  const r = run({ 'picker.more': '+{count} more' }, "t('picker.more');");
  assert.notEqual(r.status, 0);
  assert.match(r.stderr, /count value outside the plural rule: picker\.more/);
});

test('fails on a {count} value outside the rule', () => {
  const r = run({ 'x.items': '{count} items' }, "t('x.items');");
  assert.notEqual(r.status, 0);
  assert.match(r.stderr, /count value outside the plural rule: x\.items/);
});

test('fails on a {n} value outside the rule', () => {
  const r = run({ 'x.step': 'Step {n}' }, "t('x.step');");
  assert.notEqual(r.status, 0);
  assert.match(r.stderr, /count value outside the plural rule: x\.step/);
});

test('passes on en.ts of this repo', () => {
  const r = spawnSync(process.execPath, [script], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
});
