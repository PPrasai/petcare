import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

// CON-petcare-003 I-20: every migration from the v2 contract on (0002, 0003, 0004, ...) only adds.
const dir = join(dirname(fileURLToPath(import.meta.url)), '../src/db/migrations');
const files = readdirSync(dir)
  .filter((f) => /^\d{4}_.*\.sql$/.test(f) && f >= '0002')
  .sort();
const read = (prefix: string) => {
  const name = files.find((f) => f.startsWith(prefix));
  return name ? readFileSync(join(dir, name), 'utf8') : '';
};

describe('migrations from 0002 on are expand-only (I-20)', () => {
  it('includes 0002 to 0007', () => {
    for (const prefix of ['0002_', '0003_', '0004_', '0005_', '0006_', '0007_']) {
      expect(
        files.some((f) => f.startsWith(prefix)),
        prefix,
      ).toBe(true);
    }
  });

  it.each(files)('%s has no DROP, ALTER ... TYPE, SET NOT NULL, UPDATE, DELETE or INSERT', (f) => {
    const sql = readFileSync(join(dir, f), 'utf8');
    expect(sql).not.toMatch(/\bDROP\b/i);
    expect(sql).not.toMatch(/ALTER\s+COLUMN[^;]*\bTYPE\b/i);
    expect(sql).not.toMatch(/SET\s+NOT\s+NULL/i);
    expect(sql).not.toMatch(/^\s*(UPDATE|DELETE|INSERT)\b/im);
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
});
