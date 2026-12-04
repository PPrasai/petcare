import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { newLinkKey } from '../src/infra/link-cipher';
import { ApiClient } from './support/api-client';
import { mutation, pushOne } from './support/sync-helpers';
import { createTestApp } from './support/test-app';
import type { TestApp } from './support/test-app';
import { testConfig } from './support/test-config';
import { createTestDatabase } from './support/test-db';
import type { TestDatabase } from './support/test-db';
import { createPeople, shareHousehold } from './support/world';
import type { People } from './support/world';

/**
 * CON-petcare-003 I-21 and CON-petcare-001 I-10 (link half): the emergency link is stored
 * sealed under EMERGENCY_LINK_KEY, so getEmergencyLink shows the same URL again.
 */
let database: TestDatabase;
let api: TestApp;
let noKey: TestApp;
let otherKey: TestApp;
let people: People;
let householdId: string;
const files = () => mkdtempSync(join(tmpdir(), 'petcare-emlink-'));
const tokenOf = (url: string) => /\/e\/([A-Za-z0-9_-]{43})$/.exec(url)?.[1] ?? '';
const publicPath = (token: string) => `/api/public/emergency/${token}`;
const linkPath = (cardId: string) => `/api/emergency/${cardId}/link`;

async function newCard(): Promise<string> {
  const pet = mutation(householdId, 'pet', 'create', { name: 'Momo', species: 'dog' });
  expect((await pushOne(people.owner.client, pet)).status).toBe('applied');
  const card = mutation(householdId, 'emergencyCard', 'create', {
    petId: pet.id,
    visibleFields: ['name'],
    isLost: false,
  });
  expect((await pushOne(people.owner.client, card)).status).toBe('applied');
  return card.id;
}

const clientOf = (app: TestApp, client: ApiClient) => client.on(app);

beforeAll(async () => {
  database = await createTestDatabase();
  const env = {
    DATABASE_URL: database.url,
    REDIS_URL: inject('redisUrl'),
    FILES_DIR: files(),
  };
  api = await createTestApp(testConfig({ ...env, EMERGENCY_LINK_KEY: newLinkKey() }), undefined, {
    relaxRateLimits: true,
  });
  noKey = await createTestApp(testConfig({ ...env, RUN_MIGRATIONS: 'false' }), undefined, {
    relaxRateLimits: true,
  });
  otherKey = await createTestApp(
    testConfig({ ...env, RUN_MIGRATIONS: 'false', EMERGENCY_LINK_KEY: newLinkKey() }),
    undefined,
    { relaxRateLimits: true },
  );
  people = await createPeople(api);
  householdId = (await shareHousehold(people, { api, databaseUrl: database.url })).householdId;
});
afterAll(async () => {
  await Promise.all([api.close(), noKey.close(), otherKey.close()]);
  await database.drop();
});

describe('a stored link (I-21, I-10)', () => {
  it('reads back the exact URL created, for every member who can read the card', async () => {
    const cardId = await newCard();
    const created = await people.owner.client.post(linkPath(cardId));
    expect(created.statusCode).toBe(201);
    const { url, createdAt } = created.json();

    for (const member of [people.owner, people.caretaker, people.viewer]) {
      const res = await member.client.get(linkPath(cardId));
      expect(res.statusCode).toBe(200);
      expect(res.json()).toEqual({ url, createdAt });
    }
  });

  it('changes on regenerate; the old URL is a 404 and the new one is read back', async () => {
    const cardId = await newCard();
    const first = (await people.owner.client.post(linkPath(cardId))).json().url;
    const second = (await people.owner.client.post(linkPath(cardId))).json().url;
    expect(second).not.toBe(first);
    expect((await people.owner.client.get(linkPath(cardId))).json().url).toBe(second);
    const anonymous = new ApiClient(api);
    expect((await anonymous.get(publicPath(tokenOf(first)))).statusCode).toBe(404);
    expect((await anonymous.get(publicPath(tokenOf(second)))).statusCode).toBe(200);
  });

  it('is a 404 before a link exists, after revoke, for outsiders and for a missing card', async () => {
    const cardId = await newCard();
    expect((await people.owner.client.get(linkPath(cardId))).statusCode).toBe(404);
    await people.owner.client.post(linkPath(cardId));
    expect((await people.outsider.client.get(linkPath(cardId))).statusCode).toBe(404);
    expect((await new ApiClient(api).get(linkPath(cardId))).statusCode).toBe(401);
    expect((await people.owner.client.request('DELETE', linkPath(cardId))).statusCode).toBe(204);
    expect((await people.owner.client.get(linkPath(cardId))).statusCode).toBe(404);
    expect(
      (await people.owner.client.get(linkPath('0190a5c2-0000-7000-8000-000000000000'))).statusCode,
    ).toBe(404);
  });

  it('stores 60 sealed bytes and never the token itself', async () => {
    const cardId = await newCard();
    const token = tokenOf((await people.owner.client.post(linkPath(cardId))).json().url);
    const client = new pg.Client({ connectionString: database.url });
    await client.connect();
    try {
      const { rows } = await client.query(
        'SELECT token_ciphertext, token_hash FROM emergency_tokens WHERE card_id = $1',
        [cardId],
      );
      const sealed = rows[0].token_ciphertext as Buffer;
      expect(sealed).toHaveLength(60);
      const raw = Buffer.from(token, 'base64url');
      expect(sealed.includes(raw)).toBe(false);
      expect((rows[0].token_hash as Buffer).includes(raw)).toBe(false);
    } finally {
      await client.end();
    }
  });

  it('a ciphertext moved to another card reads as url: null', async () => {
    const a = await newCard();
    const b = await newCard();
    await people.owner.client.post(linkPath(a));
    await people.owner.client.post(linkPath(b));
    const client = new pg.Client({ connectionString: database.url });
    await client.connect();
    try {
      await client.query(
        `UPDATE emergency_tokens SET token_ciphertext =
           (SELECT token_ciphertext FROM emergency_tokens WHERE card_id = $1) WHERE card_id = $2`,
        [a, b],
      );
    } finally {
      await client.end();
    }
    const res = await people.owner.client.get(linkPath(b));
    expect(res.statusCode).toBe(200);
    expect(res.json().url).toBeNull();
  });
});

describe('without the key, or with another one (I-21)', () => {
  it('a link made without the key is shown once, then reads as active with url: null', async () => {
    const cardId = await newCard();
    const owner = clientOf(noKey, people.owner.client);
    const created = await owner.post(linkPath(cardId));
    expect(created.statusCode).toBe(201);
    const { url, createdAt } = created.json();
    expect(tokenOf(url)).toHaveLength(43);
    expect((await owner.get(linkPath(cardId))).json()).toEqual({ url: null, createdAt });
    // Even a server with a key cannot show it: nothing was sealed.
    expect((await people.owner.client.get(linkPath(cardId))).json().url).toBeNull();
    // The tag works.
    expect((await new ApiClient(noKey).get(publicPath(tokenOf(url)))).statusCode).toBe(200);
  });

  it('a link sealed under another key reads as url: null while the public GET still works', async () => {
    const cardId = await newCard();
    const { url } = (await people.owner.client.post(linkPath(cardId))).json();
    const other = clientOf(otherKey, people.owner.client);
    const res = await other.get(linkPath(cardId));
    expect(res.statusCode).toBe(200);
    expect(res.json().url).toBeNull();
    expect(
      (await clientOf(noKey, people.owner.client).get(linkPath(cardId))).json().url,
    ).toBeNull();
    expect((await new ApiClient(otherKey).get(publicPath(tokenOf(url)))).statusCode).toBe(200);
  });
});
