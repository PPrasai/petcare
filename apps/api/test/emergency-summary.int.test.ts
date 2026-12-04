import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ApiClient } from './support/api-client';
import { createEmergencyWorld, settle } from './support/emergency-world';
import type { EmergencyWorld } from './support/emergency-world';
import { mutation, pushOne } from './support/sync-helpers';

// QA-51 (i)-(vi), CON-petcare-001 I-12 and CON-petcare-003 I-25: the summary, marking seen and
// the board-only read. The world's clock starts at 2026-12-04T10:00:00Z and only moves on `advance`.
let w: EmergencyWorld;
beforeAll(async () => {
  w = await createEmergencyWorld();
});
afterAll(async () => {
  await w.close();
});

const NOW = '2026-12-04T10:00:00.000Z';
const summaryUrl = () => `/api/households/${w.householdId}/emergency-summary`;
const seenUrl = (cardId: string) => `/api/emergency/${cardId}/seen`;
const boardUrl = (token: string) => `/api/public/emergency/${token}/board`;
const cardUrl = (token: string) => `/api/public/emergency/${token}`;
const at = (minutes: number) => new Date(Date.parse(NOW) + minutes * 60_000).toISOString();
/** The wire form of an instant: no .000 fraction (CON-petcare-001 Instant). */
const wire = (iso: string) => iso.replace(/\.000Z$/, 'Z');

async function summary(client = w.people.owner.client) {
  const res = await client.get(summaryUrl());
  expect(res.statusCode).toBe(200);
  return res.json().cards as {
    cardId: string;
    petId: string;
    seenAt: string | null;
    newScans: number;
    newMessages: number;
    newLocations: number;
  }[];
}
const entry = async (cardId: string, client = w.people.owner.client) =>
  (await summary(client)).find((c) => c.cardId === cardId);

const addScan = (cardId: string, when: string) =>
  w.query('INSERT INTO emergency_scans (id, card_id, at, device) VALUES ($1, $2, $3, $4)', [
    randomUUID(),
    cardId,
    when,
    'android',
  ]);
const addReply = async (
  cardId: string,
  when: string,
  fields: { message?: string; contact?: string; lat?: number; lng?: number },
) => {
  const id = randomUUID();
  await w.query(
    'INSERT INTO emergency_replies (id, card_id, at, message, contact, lat, lng) VALUES ($1,$2,$3,$4,$5,$6,$7)',
    [
      id,
      cardId,
      when,
      fields.message ?? null,
      fields.contact ?? null,
      fields.lat ?? null,
      fields.lng ?? null,
    ],
  );
  return id;
};
const seenRows = async (cardId: string, userId?: string) =>
  (
    await w.query(
      userId
        ? 'SELECT seen_at FROM emergency_seen WHERE card_id = $1 AND user_id = $2'
        : 'SELECT seen_at FROM emergency_seen WHERE card_id = $1',
      userId ? [cardId, userId] : [cardId],
    )
  ).rows;
const mark = (client: ApiClient, cardId: string, upTo: string, headers?: Record<string, string>) =>
  client.request('PUT', seenUrl(cardId), { upTo }, headers);

describe('summary (QA-51 i, I-12)', () => {
  it('lists only linked cards and counts per CON-003 2.7.7, for every member', async () => {
    const linkedA = await w.newCard();
    const linkedB = await w.newCard();
    const unlinked = await w.newCard();
    await w.link(linkedA.cardId);
    await w.link(linkedB.cardId);
    await addScan(linkedA.cardId, at(1));
    await addScan(linkedA.cardId, at(2));
    await addReply(linkedA.cardId, at(3), { message: 'Seen near the park' });
    await addReply(linkedA.cardId, at(4), { lat: 27.7, lng: 85.3 });
    await addReply(linkedA.cardId, at(5), { message: 'Both', lat: 27.7, lng: 85.3 });
    await addReply(linkedA.cardId, at(6), { contact: '555-0100' });
    const hidden = await addReply(linkedA.cardId, at(7), { message: 'Hidden one' });
    expect(
      (
        await w.people.owner.client.put(
          `/api/emergency/${linkedA.cardId}/replies/${hidden}/hidden`,
          {},
        )
      ).statusCode,
    ).toBe(204);
    expect(
      (
        await w.people.owner.client.post(`/api/emergency/${linkedA.cardId}/notes`, {
          message: 'A household note',
        })
      ).statusCode,
    ).toBe(201);

    for (const who of ['owner', 'caretaker', 'viewer'] as const) {
      const cards = await summary(w.people[who].client);
      const ids = cards.map((c) => c.cardId);
      expect(ids).toContain(linkedA.cardId);
      expect(ids).toContain(linkedB.cardId);
      expect(ids).not.toContain(unlinked.cardId);
      expect(cards.find((c) => c.cardId === linkedA.cardId)).toEqual({
        cardId: linkedA.cardId,
        petId: linkedA.petId,
        seenAt: null,
        newScans: 2,
        // message, message + location, hidden message; notes and contact-only never count
        newMessages: 3,
        // location, message + location
        newLocations: 2,
      });
      expect(cards.find((c) => c.cardId === linkedB.cardId)).toMatchObject({
        newScans: 0,
        newMessages: 0,
        newLocations: 0,
      });
    }
  });

  it('answers 404 to a non-member and 401 without a session', async () => {
    expect((await w.people.outsider.client.get(summaryUrl())).statusCode).toBe(404);
    const anonymous = await new ApiClient(w.api).get(summaryUrl());
    expect(anonymous.statusCode).toBe(401);
  });
});

describe('marking seen (QA-51 i to iv, I-12, I-25)', () => {
  it('needs a session and the Origin rule, and a body with upTo', async () => {
    const { cardId } = await w.newCard();
    await w.link(cardId);
    const anonymous = await new ApiClient(w.api).request('PUT', seenUrl(cardId), { upTo: NOW });
    expect(anonymous.statusCode).toBe(401);
    const foreign = await mark(w.people.owner.client, cardId, NOW, {
      origin: 'https://evil.example',
    });
    expect(foreign.statusCode).toBe(403);
    expect(foreign.json().code).toBe('badOrigin');
    expect((await w.people.owner.client.request('PUT', seenUrl(cardId), {})).statusCode).toBe(400);
    expect(
      (await w.people.owner.client.request('PUT', seenUrl(cardId), { upTo: 'soon' })).statusCode,
    ).toBe(400);
    expect(await seenRows(cardId)).toHaveLength(0);
  });

  it('checks the card, then the link: unknown card, non-member and no link are all 404', async () => {
    const { cardId } = await w.newCard();
    expect((await mark(w.people.owner.client, cardId, NOW)).statusCode).toBe(404); // no link yet
    await w.link(cardId);
    expect((await mark(w.people.outsider.client, cardId, NOW)).statusCode).toBe(404);
    expect((await mark(w.people.owner.client, randomUUID(), NOW)).statusCode).toBe(404);
    expect((await mark(w.people.owner.client, cardId, NOW)).statusCode).toBe(204);
  });

  it('a viewer may mark seen (QA-51 i)', async () => {
    const { cardId } = await w.newCard();
    await w.link(cardId);
    await addScan(cardId, at(-30));
    expect((await mark(w.people.viewer.client, cardId, NOW)).statusCode).toBe(204);
    expect((await entry(cardId, w.people.viewer.client))?.newScans).toBe(0);
  });

  it('(ii) all counts go to 0, then a later scan makes newScans 1', async () => {
    const { cardId } = await w.newCard();
    await w.link(cardId);
    await addScan(cardId, at(-50));
    await addReply(cardId, at(-40), { message: 'hi', lat: 1, lng: 2 });
    expect(await entry(cardId)).toMatchObject({ newScans: 1, newMessages: 1, newLocations: 1 });
    expect((await mark(w.people.owner.client, cardId, at(-40))).statusCode).toBe(204);
    expect(await entry(cardId)).toMatchObject({
      seenAt: wire(at(-40)),
      newScans: 0,
      newMessages: 0,
      newLocations: 0,
    });
    await addScan(cardId, at(-10));
    expect(await entry(cardId)).toMatchObject({ newScans: 1, newMessages: 0, newLocations: 0 });
  });

  it('(iii) never moves back and is capped at the service clock, not the database now()', async () => {
    const { cardId } = await w.newCard();
    await w.link(cardId);
    const userId = w.people.owner.userId;
    expect((await mark(w.people.owner.client, cardId, at(-20))).statusCode).toBe(204);
    expect((await mark(w.people.owner.client, cardId, at(-60))).statusCode).toBe(204);
    expect((await seenRows(cardId, userId))[0].seen_at.toISOString()).toBe(at(-20));
    // a time after the service clock: the cap is the service clock, not the database's now()
    // (this fake clock is 2026-12-04T10:00, behind the database, so a database-now cap would
    // store at(120); the contract's "clock ahead of the database" case caps the same way)
    expect((await mark(w.people.owner.client, cardId, at(120))).statusCode).toBe(204);
    expect((await seenRows(cardId, userId))[0].seen_at.toISOString()).toBe(NOW);
    expect((await mark(w.people.owner.client, cardId, at(-5))).statusCode).toBe(204);
    expect((await seenRows(cardId, userId))[0].seen_at.toISOString()).toBe(NOW);
    // the clock moves on: a later upTo now stores the new now
    w.advance(30 * 60_000);
    try {
      expect((await mark(w.people.owner.client, cardId, at(25))).statusCode).toBe(204);
      expect((await seenRows(cardId, userId))[0].seen_at.toISOString()).toBe(at(25));
    } finally {
      w.advance(-30 * 60_000);
    }
  });

  it('(iv) is per user: another member keeps their own counts', async () => {
    const { cardId } = await w.newCard();
    await w.link(cardId);
    await addScan(cardId, at(-5));
    expect((await mark(w.people.caretaker.client, cardId, NOW)).statusCode).toBe(204);
    expect((await entry(cardId, w.people.caretaker.client))?.newScans).toBe(0);
    expect((await entry(cardId, w.people.owner.client))?.newScans).toBe(1);
    expect((await entry(cardId, w.people.owner.client))?.seenAt).toBeNull();
  });
});

describe('board-only read (QA-51 v, I-12, I-25)', () => {
  it('equals the card GET board and isLost, with no scan and no push, as the first request from an IP', async () => {
    const { cardId } = await w.newCard();
    const token = await w.link(cardId);
    await w.people.owner.client.post(`/api/emergency/${cardId}/notes`, { message: 'Hello' });
    await addReply(cardId, at(-1), { message: 'Found him', lat: 1, lng: 2, contact: 'x' });
    await addReply(cardId, at(-2), { contact: 'only contact' });
    w.pushes.length = 0;

    const fresh = new ApiClient(w.api, undefined, '192.0.2.77');
    const res = await fresh.get(boardUrl(token));
    expect(res.statusCode).toBe(200);
    expect(res.headers['cache-control']).toBe('no-store');
    await settle();
    expect(await w.scansOf(cardId)).toBe(0);
    expect(w.pushes).toEqual([]);

    // the same IP: the board read must not have set the scan de-duplication key
    const card = (await fresh.get(cardUrl(token))).json();
    await w.scansOf(cardId, 1);
    expect(res.json()).toEqual({ isLost: card.isLost, board: card.board });
    expect(res.json().board.map((e: { message: string }) => e.message)).toContain('Found him');
    expect(JSON.stringify(res.json())).not.toMatch(/contact|only contact|lat|lng/);
  });

  it('carries lostSince and lostMessage exactly as the card GET does', async () => {
    const { cardId } = await w.newCard();
    const token = await w.link(cardId);
    const quiet = (await new ApiClient(w.api).get(boardUrl(token))).json();
    expect(quiet).toEqual({ isLost: false, board: [] });
    const lost = mutation(
      w.householdId,
      'emergencyCard',
      'update',
      { isLost: true, lostSince: at(-90), lostMessage: 'Please call' },
      { id: cardId, baseVersion: 1 },
    );
    expect((await pushOne(w.people.owner.client, lost)).status).toBe('applied');
    const board = (await new ApiClient(w.api).get(boardUrl(token))).json();
    const card = (await new ApiClient(w.api).get(cardUrl(token))).json();
    expect(board.isLost).toBe(true);
    expect(board.lostSince).toBe(card.lostSince);
    expect(board.lostMessage).toBe('Please call');
    expect(board.lostMessage).toBe(card.lostMessage);
  });

  it('shares one 60 per minute IP bucket with the card GET: the 61st request is 429', async () => {
    const { cardId } = await w.newCard();
    const token = await w.link(cardId);
    const client = new ApiClient(w.api, undefined, '192.0.2.99');
    for (let i = 0; i < 60; i++) {
      const res = await client.get(i % 2 === 0 ? cardUrl(token) : boardUrl(token));
      expect(res.statusCode, `request ${i + 1}`).toBe(200);
    }
    expect((await client.get(boardUrl(token))).statusCode).toBe(429);
    expect((await client.get(cardUrl(token))).statusCode).toBe(429);
    await settle();
  });

  it('answers 404 for an unknown, malformed or revoked token', async () => {
    const { cardId } = await w.newCard();
    const token = await w.link(cardId);
    const client = new ApiClient(w.api, undefined, '192.0.2.120');
    expect((await client.get(boardUrl('A'.repeat(43)))).statusCode).toBe(404);
    expect((await client.get(boardUrl('short'))).statusCode).toBe(404);
    expect((await client.get(boardUrl(token))).statusCode).toBe(200);
    expect(
      (await w.people.owner.client.request('DELETE', `/api/emergency/${cardId}/link`)).statusCode,
    ).toBe(204);
    expect((await client.get(boardUrl(token))).statusCode).toBe(404);
  });
});

describe('seen rows follow the link (QA-51 vi, I-25)', () => {
  async function seeded() {
    const ids = await w.newCard();
    const token = await w.link(ids.cardId);
    await addScan(ids.cardId, at(-5));
    for (const who of ['owner', 'caretaker', 'viewer'] as const) {
      expect((await mark(w.people[who].client, ids.cardId, NOW)).statusCode).toBe(204);
    }
    expect(await seenRows(ids.cardId)).toHaveLength(3);
    return { ...ids, token };
  }
  const tombstone = (type: string, id: string) =>
    pushOne(
      w.people.owner.client,
      mutation(w.householdId, type, 'delete', {}, { id, baseVersion: 1 }),
    );

  it('regenerate and revoke leave none, and the new link starts unseen', async () => {
    const { cardId } = await seeded();
    await w.link(cardId);
    expect(await seenRows(cardId)).toHaveLength(0);
    await addScan(cardId, at(-1));
    expect((await entry(cardId, w.people.viewer.client))?.seenAt).toBeNull();
    expect((await mark(w.people.owner.client, cardId, NOW)).statusCode).toBe(204);
    expect(
      (await w.people.owner.client.request('DELETE', `/api/emergency/${cardId}/link`)).statusCode,
    ).toBe(204);
    expect(await seenRows(cardId)).toHaveLength(0);
  });

  it('card tombstone and pet delete leave none', async () => {
    const a = await seeded();
    expect((await tombstone('emergencyCard', a.cardId)).status).toBe('applied');
    expect(await seenRows(a.cardId)).toHaveLength(0);
    const b = await seeded();
    expect((await tombstone('pet', b.petId)).status).toBe('applied');
    expect(await seenRows(b.cardId)).toHaveLength(0);
  });
});
