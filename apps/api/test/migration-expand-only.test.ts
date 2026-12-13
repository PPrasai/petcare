import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

// CON-petcare-003 I-20: every migration from the v2 contract on (0002, 0003, 0004, ...) only adds.
const dir = join(dirname(fileURLToPath(import.meta.url)), '../src/db/migrations');
const files = readdirSync(dir)
  .filter((f) => /^\d{4}_.*\.sql$/.test(f) && f >= '0002')
  .sort();
const metaDir = join(dir, 'meta');

interface Snapshot {
  tables: Record<
    string,
    {
      columns?: Record<string, { notNull?: boolean }>;
      checkConstraints?: Record<string, { value: string }>;
    }
  >;
}
const journalTags: string[] = (
  JSON.parse(readFileSync(join(metaDir, '_journal.json'), 'utf8')) as {
    entries: { tag: string }[];
  }
).entries.map((e) => e.tag);

/** The snapshot of the migration before `file`, found through `_journal.json` (I-20, v0.8.0). */
function previousSnapshot(file: string): Snapshot | null {
  const at = journalTags.indexOf(file.replace(/\.sql$/, ''));
  if (at < 1) return null;
  const prev = (journalTags[at - 1] ?? '').slice(0, 4);
  return JSON.parse(readFileSync(join(metaDir, `${prev}_snapshot.json`), 'utf8')) as Snapshot;
}

const IN_LIST = /^"(\w+)"\."(\w+)"\s+IN\s*\(((?:\s*'[^']*'\s*,?)+)\)$/;
const inList = (expr: string) => {
  const m = IN_LIST.exec(expr.trim());
  if (!m) return null;
  const [, table = '', column = '', list = ''] = m;
  return { table, column, values: [...list.matchAll(/'([^']*)'/g)].map((v) => v[1] ?? '') };
};

const DROP_NOT_NULL = /ALTER TABLE "(\w+)" ALTER COLUMN "(\w+)" DROP NOT NULL;/g;
const PAIR_CHECK =
  /ALTER TABLE "(\w+)" ADD CONSTRAINT "(\w+)" CHECK \(\("(\w+)"\."(\w+)" IS NULL\) = \("(\w+)"\."(\w+)" IS NULL\)\);/g;

/**
 * I-20 second exception (v0.10.0): each `DROP NOT NULL` needs exactly one pair CHECK in the same file,
 * on the same table, over the two columns `a` and `b`; both are dropped, and the previous snapshot
 * shows both `notNull: true`. Returns the reasons it fails.
 */
function dropNotNullViolations(sql: string, previous: Snapshot | null): string[] {
  const drops = [...sql.matchAll(DROP_NOT_NULL)] as unknown as [string, string, string][];
  if (drops.length === 0) return [];
  const bad: string[] = [];
  const checks = [...sql.matchAll(PAIR_CHECK)] as unknown as string[][];
  if (checks.length !== 1) return ['DROP NOT NULL without exactly one pair CHECK in the same file'];
  const [, table = '', , t1 = '', a = '', t2 = '', b = ''] = checks[0] ?? [];
  if (t1 !== table || t2 !== table) bad.push('the pair CHECK is on another table');
  const dropped = new Set(drops.filter((d) => d[1] === table).map((d) => d[2]));
  if (drops.some((d) => d[1] !== table)) bad.push('DROP NOT NULL on a table other than the pair');
  if (!dropped.has(a) || !dropped.has(b) || a === b) {
    bad.push('both columns of the pair must lose NOT NULL');
  }
  if ([...dropped].some((c) => c !== a && c !== b)) bad.push('DROP NOT NULL on a non-pair column');
  for (const c of [a, b]) {
    if (previous?.tables[`public.${table}`]?.columns?.[c]?.notNull !== true) {
      bad.push(`${c} is not NOT NULL in the previous snapshot`);
    }
  }
  return bad;
}

/**
 * I-20 with its v0.8.0 exception: no DROP, ALTER ... TYPE, SET NOT NULL, UPDATE, DELETE or INSERT,
 * except `DROP CONSTRAINT c` of an `IN`-list CHECK that the same file re-adds once, on the same
 * column, as an `IN` list with a superset of the old values. Returns the reasons it fails.
 */
function i20Violations(sql: string, previous: Snapshot | null): string[] {
  const bad: string[] = [];
  if (/ALTER\s+COLUMN[^;]*\bTYPE\b/i.test(sql)) bad.push('ALTER COLUMN TYPE');
  if (/SET\s+NOT\s+NULL/i.test(sql)) bad.push('SET NOT NULL');
  if (/^\s*(UPDATE|DELETE|INSERT)\b/im.test(sql)) bad.push('UPDATE, DELETE or INSERT');
  const constraintDrops = [...sql.matchAll(/ALTER TABLE "(\w+)" DROP CONSTRAINT "(\w+)";/g)];
  const rest = sql
    .replace(/ALTER TABLE "\w+" DROP CONSTRAINT "\w+";/g, '')
    .replace(DROP_NOT_NULL, '');
  bad.push(...dropNotNullViolations(sql, previous));
  if (/\bDROP\b/i.test(rest)) bad.push('DROP other than a CHECK constraint');
  for (const [, table, name] of constraintDrops as unknown as [string, string, string][]) {
    const old = previous?.tables[`public.${table}`]?.checkConstraints?.[name]?.value;
    const before = old === undefined ? null : inList(old);
    if (!before) {
      bad.push(`${name} is not an IN-list CHECK in the previous snapshot`);
      continue;
    }
    const adds = [
      ...sql.matchAll(
        new RegExp(`ALTER TABLE "${table}" ADD CONSTRAINT "${name}" CHECK \\((.*)\\);`, 'g'),
      ),
    ];
    const after = adds.length === 1 ? inList(adds[0]?.[1] ?? '') : null;
    if (!after) bad.push(`${name} is not re-added exactly once as an IN-list CHECK`);
    else if (after.table !== before.table || after.column !== before.column)
      bad.push(`${name} is re-added on another column`);
    else if (!before.values.every((v) => after.values.includes(v)))
      bad.push(`${name} is re-added with a narrower list`);
  }
  return bad;
}

const read = (prefix: string) => {
  const name = files.find((f) => f.startsWith(prefix));
  return name ? readFileSync(join(dir, name), 'utf8') : '';
};

describe('migrations from 0002 on are expand-only (I-20)', () => {
  it('includes 0002 to 0009', () => {
    for (const prefix of ['0002_', '0003_', '0004_', '0005_', '0006_', '0007_', '0008_', '0009_']) {
      expect(
        files.some((f) => f.startsWith(prefix)),
        prefix,
      ).toBe(true);
    }
  });

  it.each(files)(
    '%s passes I-20 (no DROP but a widened IN-list CHECK, no TYPE, SET NOT NULL or row change)',
    (f) => {
      expect(i20Violations(readFileSync(join(dir, f), 'utf8'), previousSnapshot(f))).toEqual([]);
    },
  );

  describe('the I-20 exception rejects each way to fail', () => {
    const prev: Snapshot = {
      tables: {
        'public.t': {
          checkConstraints: {
            c: { value: `"t"."col" IN ('a','b')` },
            n: { value: `"t"."col" ~ '^x$'` },
          },
        },
      },
    };
    const drop = (c: string) => `ALTER TABLE "t" DROP CONSTRAINT "${c}";\n`;
    const add = (c: string, expr: string) =>
      `ALTER TABLE "t" ADD CONSTRAINT "${c}" CHECK (${expr});`;
    const ok = drop('c') + add('c', `"t"."col" IN ('a','b','c')`);
    it('accepts a superset re-add (control)', () => {
      expect(i20Violations(ok, prev)).toEqual([]);
    });
    it.each([
      ['a narrower list', drop('c') + add('c', `"t"."col" IN ('a')`)],
      ['another column', drop('c') + add('c', `"t"."other" IN ('a','b','c')`)],
      ['a non-IN expression', drop('c') + add('c', `"t"."col" ~ '^a$'`)],
      ['a drop with no re-add', drop('c')],
      ['a dropped CHECK that is not an IN list', drop('n') + add('n', `"t"."col" IN ('a')`)],
      ['a DROP COLUMN', 'ALTER TABLE "t" DROP COLUMN "col";'],
      [
        'a constraint that is not in the snapshot',
        drop('zz') + add('zz', `"t"."col" IN ('a','b')`),
      ],
      ['an UPDATE', `${ok}\nUPDATE "t" SET "col" = 'c';`],
    ])('%s', (_name, sql) => {
      expect(i20Violations(sql, prev)).not.toEqual([]);
    });
  });

  describe('the I-20 second exception (DROP NOT NULL of an amount pair) rejects each way to fail', () => {
    const col = (notNull: boolean) => ({ notNull });
    const prevPair: Snapshot = {
      tables: { 'public.m': { columns: { q: col(true), u: col(true) } } },
    };
    const dq = 'ALTER TABLE "m" ALTER COLUMN "q" DROP NOT NULL;\n';
    const du = 'ALTER TABLE "m" ALTER COLUMN "u" DROP NOT NULL;\n';
    const pair = (t = 'm') =>
      `ALTER TABLE "${t}" ADD CONSTRAINT "m_pair" CHECK (("${t}"."q" IS NULL) = ("${t}"."u" IS NULL));`;
    it('accepts both columns dropped with the pair CHECK (control)', () => {
      expect(i20Violations(dq + du + pair(), prevPair)).toEqual([]);
    });
    it.each([
      ['a DROP NOT NULL alone', dq],
      ['a pair CHECK on another table', dq + du + pair('other')],
      ['one column of the pair left NOT NULL', dq + pair()],
    ])('%s', (_name, sql) => {
      expect(i20Violations(sql, prevPair)).not.toEqual([]);
    });
    it('a pair whose previous snapshot has one column already nullable', () => {
      const prev: Snapshot = {
        tables: { 'public.m': { columns: { q: col(true), u: col(false) } } },
      };
      expect(i20Violations(dq + du + pair(), prev)).not.toEqual([]);
    });
  });

  it('0002 adds the two reminder columns as nullable, with no default', () => {
    const sql = read('0002_');
    expect(sql).toMatch(/ALTER TABLE "reminders" ADD COLUMN "category" text;/);
    expect(sql).toMatch(/ALTER TABLE "reminders" ADD COLUMN "audience_user_id" text;/);
  });

  it('0004 adds emergency_replies.hidden_at as nullable, with no default', () => {
    expect(read('0004_')).toMatch(
      /ALTER TABLE "emergency_replies" ADD COLUMN "hidden_at" timestamp with time zone;/,
    );
  });

  it('0005 only creates emergency_seen', () => {
    const sql = read('0005_');
    expect(sql).toMatch(/CREATE TABLE "emergency_seen"/);
    expect(sql).not.toMatch(/ALTER TABLE "(?!emergency_seen")/);
    expect(sql.match(/CREATE TABLE/g)).toHaveLength(1);
  });

  it('0006 adds the three nullable columns with no default', () => {
    const sql = read('0006_');
    expect(sql).toMatch(/ALTER TABLE "pets" ADD COLUMN "passed_on" date;/);
    expect(sql).toMatch(/ALTER TABLE "medications" ADD COLUMN "condition_id" uuid;/);
    expect(sql).toMatch(/ALTER TABLE "symptom_entries" ADD COLUMN "condition_id" uuid;/);
    expect(sql.match(/ADD COLUMN/g)).toHaveLength(3);
  });

  it('0007 adds the two list columns', () => {
    const sql = read('0007_');
    expect(sql).toContain(
      `ALTER TABLE "medications" ADD COLUMN "condition_ids" uuid[] DEFAULT '{}' NOT NULL;`,
    );
    expect(sql).toContain(
      `ALTER TABLE "medications" ADD COLUMN "symptom_ids" uuid[] DEFAULT '{}' NOT NULL;`,
    );
    expect(sql.match(/ADD COLUMN/g)).toHaveLength(2);
    expect(sql.match(/ALTER TABLE/g)).toHaveLength(2);
  });

  it('0008 widens the theme CHECK to six modes and sets the default to time, under the I-20 exception', () => {
    const sql = read('0008_');
    expect(sql).toContain(
      'ALTER TABLE "user_preferences" DROP CONSTRAINT "user_preferences_theme_check";',
    );
    expect(sql).toContain(
      `ALTER TABLE "user_preferences" ALTER COLUMN "theme" SET DEFAULT 'time';`,
    );
    expect(sql).toContain(
      `ALTER TABLE "user_preferences" ADD CONSTRAINT "user_preferences_theme_check" CHECK ("user_preferences"."theme" IN ('time','system','light','dawn','dusk','dark'));`,
    );
    expect(sql.match(/DROP/g)).toHaveLength(1);
    expect(sql.match(/ALTER TABLE/g)).toHaveLength(3);
    expect(sql).not.toMatch(/^\s*(UPDATE|DELETE|INSERT)\b/im);
  });

  it('0009 drops NOT NULL from the meal preset amount pair under the I-20 second exception', () => {
    const sql = read('0009_');
    expect(sql).toContain('ALTER TABLE "meal_presets" ALTER COLUMN "quantity" DROP NOT NULL;');
    expect(sql).toContain('ALTER TABLE "meal_presets" ALTER COLUMN "quantity_unit" DROP NOT NULL;');
    expect(sql).toContain(
      'ALTER TABLE "meal_presets" ADD CONSTRAINT "meal_presets_amount_pair" CHECK (("meal_presets"."quantity" IS NULL) = ("meal_presets"."quantity_unit" IS NULL));',
    );
    expect(sql.match(/ALTER TABLE/g)).toHaveLength(3);
    expect(sql).not.toMatch(/^\s*(UPDATE|DELETE|INSERT)\b/im);
  });
});
