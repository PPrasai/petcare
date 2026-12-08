import { execFile } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { DEFAULT_PREFERENCES } from '@petcare/domain';
import { ApiClient, uniqueEmail } from './support/api-client';
import { createTestApp } from './support/test-app';
import type { TestApp } from './support/test-app';
import { testConfig } from './support/test-config';
import { createTestDatabase, sql } from './support/test-db';
import type { TestDatabase } from './support/test-db';

// CON-petcare-003 I-31: the operator command that moves old `system` rows to `time`.
const run = promisify(execFile);
const apiDir = join(dirname(fileURLToPath(import.meta.url)), '..');

let database: TestDatabase;
let api: TestApp;
beforeAll(async () => {
  database = await createTestDatabase();
  api = await createTestApp(
    testConfig({ DATABASE_URL: database.url, REDIS_URL: inject('redisUrl') }),
  );
});
afterAll(async () => {
  await api.close();
  await database.drop();
});

async function userWith(theme: string): Promise<void> {
  const c = new ApiClient(api);
  await c.signUp(uniqueEmail('move'), 'Pat Example');
  const put = await c.put('/api/me/preferences', { ...DEFAULT_PREFERENCES, theme });
  expect(put.statusCode).toBe(200);
}

async function moveOnce(): Promise<string> {
  const { stdout } = await run(
    process.execPath,
    ['--import', 'tsx', 'src/cli/index.ts', 'move-theme-to-time'],
    {
      cwd: apiDir,
      env: {
        ...process.env,
        NODE_ENV: 'test',
        DATABASE_URL: database.url,
        BETTER_AUTH_SECRET: 'test-secret-test-secret-test-secret-123',
        APP_ORIGIN: 'http://localhost:5173',
        OTEL_SDK_DISABLED: 'true',
      },
    },
  );
  return stdout.trim();
}

const rows = () =>
  sql<{ user_id: string; theme: string; stamp: string }>(
    database.url,
    "SELECT user_id, theme, (updated_at > timestamptz '2020-01-02')::text AS stamp FROM user_preferences ORDER BY user_id",
  );

describe('I-31 move-theme-to-time', () => {
  it('I-31: move-theme-to-time changes only system rows to time, and a second run changes 0 rows', async () => {
    await userWith('system');
    await userWith('system');
    await userWith('light');
    await userWith('dark');
    await sql(database.url, "UPDATE user_preferences SET updated_at = timestamptz '2020-01-01'");

    expect(await moveOnce()).toBe('moved 2 themes to time');
    const after = await rows();
    expect(after.filter((r) => r.theme === 'time')).toHaveLength(2);
    expect(after.filter((r) => r.theme === 'light')).toHaveLength(1);
    expect(after.filter((r) => r.theme === 'dark')).toHaveLength(1);
    expect(after.some((r) => r.theme === 'system')).toBe(false);
    // updated_at moved only on the rows that changed
    expect(after.filter((r) => r.stamp === 'true').map((r) => r.theme)).toEqual(['time', 'time']);

    expect(await moveOnce()).toBe('moved 0 themes to time');
    expect(await rows()).toEqual(after);
  });
});
