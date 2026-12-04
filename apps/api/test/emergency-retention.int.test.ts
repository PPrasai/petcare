import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createEmergencyWorld } from './support/emergency-world';
import type { EmergencyWorld } from './support/emergency-world';
import { mutation, pushOne } from './support/sync-helpers';

// CON-petcare-003 I-23, second half (QA-47), and I-24 / QA-50 (a)(vii): regenerate, revoke, card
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
  };
}

const tombstone = (type: string, id: string) =>
  pushOne(
    w.people.owner.client,
    mutation(w.householdId, type, 'delete', {}, { id, baseVersion: 1 }),
  );

describe('emergency activity retention (I-23)', () => {
  // QA-50 (a)(vii), I-24: regenerate leaves no notes
  it('a new link starts with no activity', async () => {
    const { cardId } = await withActivity();
    expect(await left(cardId)).toEqual({ scans: 1, replies: 1, notes: 1 });
    await w.link(cardId);
    expect(await left(cardId)).toEqual({ scans: 0, replies: 0, notes: 0 });
    const activity = (await w.people.owner.client.get(`/api/emergency/${cardId}/activity`)).json();
    expect(activity).toEqual({ scanCount: 0, scans: [], replies: [], notes: [] });
  });

  it('revoking deletes it', async () => {
    const { cardId } = await withActivity();
    expect(
      (await w.people.owner.client.request('DELETE', `/api/emergency/${cardId}/link`)).statusCode,
    ).toBe(204);
    expect(await left(cardId)).toEqual({ scans: 0, replies: 0, notes: 0 });
  });

  it('deleting the card deletes it', async () => {
    const { cardId } = await withActivity();
    expect((await tombstone('emergencyCard', cardId)).status).toBe('applied');
    expect(await left(cardId)).toEqual({ scans: 0, replies: 0, notes: 0 });
  });

  it('deleting the pet deletes it', async () => {
    const { cardId, petId } = await withActivity();
    expect((await tombstone('pet', petId)).status).toBe('applied');
    expect(await left(cardId)).toEqual({ scans: 0, replies: 0, notes: 0 });
  });
});
