import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import pg from 'pg';
import { expect, inject, vi } from 'vitest';
import { DEFAULT_PREFERENCES } from '@petcare/domain';
import { newLinkKey } from '../../src/infra/link-cipher';
import type { PushPayload, PushSender } from '../../src/services/ports';
import { ApiClient } from './api-client';
import { mutation, pushOne } from './sync-helpers';
import { createTestApp } from './test-app';
import type { TestApp } from './test-app';
import { testConfig } from './test-config';
import { createTestDatabase } from './test-db';
import type { TestDatabase } from './test-db';
import { createPeople, shareHousehold } from './world';
import type { People } from './world';

/** User-Agents for the device classes (CON-petcare-003 2.7.2). */
export const UA = {
  android:
    'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Mobile Safari/537.36',
  iphone:
    'Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Mobile/15E148 Safari/604.1',
} as const;

export interface EmergencyWorld {
  database: TestDatabase;
  api: TestApp;
  people: People;
  householdId: string;
  /** Every push sent, with the endpoint it went to. */
  pushes: { endpoint: string; payload: PushPayload }[];
  /** The controlled clock; move it with `advance`. */
  advance: (ms: number) => void;
  /** A new pet named Momo with a card; returns both ids. */
  newCard: () => Promise<{ petId: string; cardId: string }>;
  /** Creates (or regenerates) the card's link and returns its token. */
  link: (cardId: string) => Promise<string>;
  /** Opens the public card from a new client address (or the one given). */
  scan: (token: string, options?: { ip?: string; userAgent?: string }) => Promise<number>;
  /** Waits until the card has `n` scans in Postgres (recording runs after the response). */
  scansOf: (cardId: string, n?: number) => Promise<number>;
  query: (text: string, values?: unknown[]) => Promise<pg.QueryResult>;
  close: () => Promise<void>;
}

/**
 * Owner and caretaker have push on and one device each; the viewer has push off and a device.
 * The outsider is in no household with them.
 */
export async function createEmergencyWorld(): Promise<EmergencyWorld> {
  const database = await createTestDatabase();
  const pushes: EmergencyWorld['pushes'] = [];
  const sender: PushSender = {
    send: async (target, payload) => {
      pushes.push({ endpoint: target.endpoint, payload });
      return { ok: true };
    },
  };
  let now = new Date('2026-12-04T10:00:00Z');
  const api = await createTestApp(
    testConfig({
      DATABASE_URL: database.url,
      REDIS_URL: inject('redisUrl'),
      FILES_DIR: mkdtempSync(join(tmpdir(), 'petcare-emworld-')),
      EMERGENCY_LINK_KEY: newLinkKey(),
    }),
    undefined,
    { relaxRateLimits: true, pushSender: sender, clock: () => now },
  );
  const people = await createPeople(api);
  const { householdId } = await shareHousehold(people, { api, databaseUrl: database.url });
  for (const who of ['owner', 'caretaker', 'viewer'] as const) {
    const client = people[who].client;
    const prefs = { ...DEFAULT_PREFERENCES, pushEnabled: who !== 'viewer', timeZone: 'UTC' };
    expect((await client.put('/api/me/preferences', prefs)).statusCode).toBe(200);
    const res = await client.post('/api/push/subscriptions', {
      endpoint: `https://push.example.test/${who}`,
      keys: { p256dh: 'p256dh-key', auth: 'auth-key' },
    });
    expect(res.statusCode).toBe(201);
  }

  const pool = new pg.Pool({ connectionString: database.url });
  const query = (text: string, values?: unknown[]) => pool.query(text, values);
  let ip = 1;

  const world: EmergencyWorld = {
    database,
    api,
    people,
    householdId,
    pushes,
    advance: (ms) => {
      now = new Date(now.getTime() + ms);
    },
    async newCard() {
      const pet = mutation(householdId, 'pet', 'create', { name: 'Momo', species: 'dog' });
      expect((await pushOne(people.owner.client, pet)).status).toBe('applied');
      const card = mutation(householdId, 'emergencyCard', 'create', {
        petId: pet.id,
        visibleFields: ['name'],
        isLost: false,
      });
      expect((await pushOne(people.owner.client, card)).status).toBe('applied');
      return { petId: pet.id, cardId: card.id };
    },
    async link(cardId) {
      const res = await people.owner.client.post(`/api/emergency/${cardId}/link`);
      expect(res.statusCode).toBe(201);
      return /\/e\/([A-Za-z0-9_-]{43})$/.exec(res.json().url)?.[1] ?? '';
    },
    async scan(token, options = {}) {
      const client = new ApiClient(api, undefined, options.ip ?? `203.0.113.${ip++ % 250}`);
      const res = await client.request('GET', `/api/public/emergency/${token}`, undefined, {
        'user-agent': options.userAgent ?? UA.android,
      });
      return res.statusCode;
    },
    async scansOf(cardId, n) {
      const read = async () =>
        Number(
          (await query('SELECT count(*) AS n FROM emergency_scans WHERE card_id = $1', [cardId]))
            .rows[0].n,
        );
      if (n === undefined) return read();
      await vi.waitFor(async () => expect(await read()).toBe(n), { timeout: 5000 });
      return n;
    },
    query,
    async close() {
      await pool.end();
      await api.close();
      await database.drop();
    },
  };
  return world;
}

/** Lets a scan's after-response work (row, push) finish before a test looks for its absence. */
export const settle = () => new Promise((resolve) => setTimeout(resolve, 300));
