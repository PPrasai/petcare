import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ApiClient, uniqueEmail } from './support/api-client';
import { createEmergencyWorld } from './support/emergency-world';
import type { EmergencyWorld } from './support/emergency-world';
import { mutation, pushOne } from './support/sync-helpers';

// CON-petcare-003 I-25 (QA-51 vi): seen rows go with the rest; I-23, second half (QA-47), and I-24 / QA-50 (a)(vii): regenerate, revoke, card
// tombstone and pet delete leave no scans, replies or notes for the card (section 2.7.5).
let w: EmergencyWorld;
beforeAll(async () => {
  w = await createEmergencyWorld();
});
afterAll(async () => {
  await w.close();
});

/** A card with one scan, one reply and one household note. */
async function withActivity() {
  const ids = await w.newCard();
  const token = await w.link(ids.cardId);
  await w.scan(token);
  await w.scansOf(ids.cardId, 1);
  const res = await w.api.app.inject({
    method: 'POST',
    url: `/api/public/emergency/${token}/reply`,
    headers: { 'content-type': 'application/json' },
    payload: JSON.stringify({ message: 'Found him' }),
  });
  expect(res.statusCode).toBe(204);
  const note = await w.people.owner.client.post(`/api/emergency/${ids.cardId}/notes`, {
    message: 'Call the owner',
  });
  expect(note.statusCode).toBe(201);
  const seen = await w.people.owner.client.put(`/api/emergency/${ids.cardId}/seen`, {
    upTo: '2026-12-04T09:00:00Z',
  });
  expect(seen.statusCode).toBe(204);
  return ids;
}

async function left(cardId: string) {
  const count = async (table: string) =>
    Number(
      (await w.query(`SELECT count(*) AS n FROM ${table} WHERE card_id = $1`, [cardId])).rows[0].n,
    );
  return {
    scans: await count('emergency_scans'),
    replies: await count('emergency_replies'),
    notes: await count('emergency_notes'),
    seen: await count('emergency_seen'),
  };
}

const tombstone = (type: string, id: string) =>
  pushOne(
    w.people.owner.client,
    mutation(w.householdId, type, 'delete', {}, { id, baseVersion: 1 }),
  );

describe('emergency activity retention (I-23)', () => {
  // QA-50 (a)(vii), I-24: regenerate leaves no notes; I-25: no seen rows either
  it('a new link starts with no activity', async () => {
    const { cardId } = await withActivity();
    expect(await left(cardId)).toEqual({ scans: 1, replies: 1, notes: 1, seen: 1 });
    await w.link(cardId);
    expect(await left(cardId)).toEqual({ scans: 0, replies: 0, notes: 0, seen: 0 });
    const activity = (await w.people.owner.client.get(`/api/emergency/${cardId}/activity`)).json();
    expect(activity).toEqual({ scanCount: 0, scans: [], replies: [], notes: [] });
  });

  it('revoking deletes it', async () => {
    const { cardId } = await withActivity();
    expect(
      (await w.people.owner.client.request('DELETE', `/api/emergency/${cardId}/link`)).statusCode,
    ).toBe(204);
    expect(await left(cardId)).toEqual({ scans: 0, replies: 0, notes: 0, seen: 0 });
  });

  it('deleting the card deletes it', async () => {
    const { cardId } = await withActivity();
    expect((await tombstone('emergencyCard', cardId)).status).toBe('applied');
    expect(await left(cardId)).toEqual({ scans: 0, replies: 0, notes: 0, seen: 0 });
  });

  it('deleting the pet deletes it', async () => {
    const { cardId, petId } = await withActivity();
    expect((await tombstone('pet', petId)).status).toBe('applied');
    expect(await left(cardId)).toEqual({ scans: 0, replies: 0, notes: 0, seen: 0 });
  });
});

// CON-petcare-003 2.7.7, I-25: no seen time outlives the membership.
describe('seen rows leave with the member (I-25)', () => {
  /** A fresh member (caretaker) who has marked a card seen, plus the owner who has too. */
  async function joined() {
    const client = new ApiClient(w.api);
    const email = uniqueEmail('joiner');
    expect((await client.signUp(email, 'Joiner Person')).statusCode).toBe(200);
    const userId = (await client.get('/api/me')).json().user.id as string;
    await w.query(
      "INSERT INTO memberships (household_id, user_id, role) VALUES ($1, $2, 'caretaker')",
      [w.householdId, userId],
    );
    await w.api.forgetMemberships(userId);
    const { cardId } = await w.newCard();
    await w.link(cardId);
    for (const c of [client, w.people.owner.client]) {
      expect(
        (await c.put(`/api/emergency/${cardId}/seen`, { upTo: '2026-12-04T09:00:00Z' })).statusCode,
      ).toBe(204);
    }
    return { client, userId, cardId };
  }
  /** The joiner also owns a second household, with a card they have marked seen. */
  async function otherHouseholdCard(client: ApiClient) {
    const created = await client.post('/api/households', { name: 'Second home' });
    expect(created.statusCode).toBe(201);
    const otherId = created.json().id as string;
    const pet = mutation(otherId, 'pet', 'create', { name: 'Kiwi', species: 'cat' });
    expect((await pushOne(client, pet)).status).toBe('applied');
    const card = mutation(otherId, 'emergencyCard', 'create', {
      petId: pet.id,
      visibleFields: ['name'],
      isLost: false,
    });
    expect((await pushOne(client, card)).status).toBe('applied');
    expect((await client.post(`/api/emergency/${card.id}/link`)).statusCode).toBe(201);
    const seen = await client.put(`/api/emergency/${card.id}/seen`, {
      upTo: '2026-12-04T09:00:00Z',
    });
    expect(seen.statusCode).toBe(204);
    return card.id;
  }
  const rowsOf = async (cardId: string, userId: string) =>
    Number(
      (
        await w.query(
          'SELECT count(*) AS n FROM emergency_seen WHERE card_id = $1 AND user_id = $2',
          [cardId, userId],
        )
      ).rows[0].n,
    );

  it("leaving deletes the leaver's rows only", async () => {
    const { client, userId, cardId } = await joined();
    const otherCard = await otherHouseholdCard(client);
    expect((await client.post(`/api/households/${w.householdId}/leave`)).statusCode).toBe(204);
    expect(await rowsOf(cardId, userId)).toBe(0);
    expect(await rowsOf(otherCard, userId)).toBe(1);
    expect(await rowsOf(cardId, w.people.owner.userId)).toBe(1);
  });

  it("removal by the owner deletes the removed member's rows", async () => {
    const { client, userId, cardId } = await joined();
    const otherCard = await otherHouseholdCard(client);
    const res = await w.people.owner.client.request(
      'DELETE',
      `/api/households/${w.householdId}/members/${userId}`,
    );
    expect(res.statusCode).toBe(204);
    expect(await rowsOf(cardId, userId)).toBe(0);
    expect(await rowsOf(otherCard, userId)).toBe(1);
    expect(await rowsOf(cardId, w.people.owner.userId)).toBe(1);
  });

  it('deleting the account deletes the rows', async () => {
    const { client, userId, cardId } = await joined();
    expect(
      (await client.request('DELETE', '/api/me', { confirm: 'DELETE MY ACCOUNT' })).statusCode,
    ).toBe(204);
    expect(await rowsOf(cardId, userId)).toBe(0);
    expect(await rowsOf(cardId, w.people.owner.userId)).toBe(1);
  });
});
