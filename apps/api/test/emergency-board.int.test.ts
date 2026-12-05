import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { newLinkKey } from '../src/infra/link-cipher';
import { ApiClient } from './support/api-client';
import { createEmergencyWorld, settle } from './support/emergency-world';
import type { EmergencyWorld } from './support/emergency-world';
import { mutation, pushOne } from './support/sync-helpers';

// CON-petcare-003 I-24 and CON-petcare-001 I-11 (QA-50 (a) i-vii): the message board of an
// emergency link. Every case runs on its own card with its own link.
let w: EmergencyWorld;
beforeAll(async () => {
  w = await createEmergencyWorld();
});
afterAll(async () => {
  await w.close();
});

const run = promisify(execFile);
const apiDir = join(dirname(fileURLToPath(import.meta.url)), '..');
const owner = () => w.people.owner.client;
const notesUrl = (cardId: string) => `/api/emergency/${cardId}/notes`;
const hiddenUrl = (cardId: string, replyId: string) =>
  `/api/emergency/${cardId}/replies/${replyId}/hidden`;
const publicUrl = (token: string) => `/api/public/emergency/${token}`;

const board = async (token: string) => {
  const res = await new ApiClient(w.api).get(publicUrl(token));
  expect(res.statusCode).toBe(200);
  return { res, board: res.json().board as { kind: string; at: string; message: string }[] };
};
const activity = async (cardId: string, who: 'owner' | 'viewer' = 'owner') =>
  (await w.people[who].client.get(`/api/emergency/${cardId}/activity`)).json();

async function finderReply(token: string, body: unknown): Promise<void> {
  const res = await w.api.app.inject({
    method: 'POST',
    url: `${publicUrl(token)}/reply`,
    headers: { 'content-type': 'application/json' },
    payload: JSON.stringify(body),
  });
  expect(res.statusCode).toBe(204);
}

/** The reply ids of a card, oldest first. */
async function replyIds(cardId: string): Promise<string[]> {
  const { rows } = await w.query(
    'SELECT id FROM emergency_replies WHERE card_id = $1 ORDER BY at, id',
    [cardId],
  );
  return rows.map((r) => r.id as string);
}

async function note(cardId: string, message: string, who: 'owner' | 'caretaker' = 'owner') {
  const res = await w.people[who].client.post(notesUrl(cardId), { message });
  expect(res.statusCode).toBe(201);
  w.advance(1000);
  return res.json() as { id: string; at: string };
}

async function countOf(table: string, cardId: string) {
  const { rows } = await w.query(`SELECT count(*)::int AS n FROM ${table} WHERE card_id = $1`, [
    cardId,
  ]);
  return rows[0].n as number;
}

/** Inserts `n` notes straight into Postgres, one second apart, oldest first. */
async function seedNotes(cardId: string, n: number, label = 'seed') {
  const base = Date.now();
  for (let i = 0; i < n; i++) {
    await w.query(
      'INSERT INTO emergency_notes (id, card_id, author_user_id, message, at) VALUES ($1, $2, $3, $4, $5)',
      [
        randomUUID(),
        cardId,
        w.people.owner.userId,
        `${label} ${i}`,
        new Date(base + i * 1000).toISOString(),
      ],
    );
  }
}

describe('QA-50 (a)(i) what the public board shows', () => {
  it('shows the 2 notes and the visible finder message, oldest first, and no private value', async () => {
    // I-24: the board is oldest first and holds notes plus non-hidden finder replies with a
    // message; a hidden reply and a message-less reply are absent. I-11: no contact, location,
    // device, member name or id appears in the public body.
    const { cardId } = await w.newCard();
    const token = await w.link(cardId);
    expect((await board(token)).board).toEqual([]); // an empty board is []

    const first = await note(cardId, 'Call us on the gate bell');
    // hidden reply: has a message and a contact
    await finderReply(token, { message: 'hidden words', contact: '555 0100 hidden' });
    w.advance(1000);
    // message-less reply: a contact and a location
    await finderReply(token, {
      contact: 'plain contact 555 0111',
      location: { lat: 27.7123, lng: 85.3123, accuracyM: 9 },
    });
    w.advance(1000);
    // visible reply: message, contact and location
    await finderReply(token, {
      message: 'Found him by the bakery',
      contact: 'visible contact 555 0122',
      location: { lat: 41.5555, lng: -73.4444, accuracyM: 7 },
    });
    w.advance(1000);
    const second = await note(cardId, 'He is friendly');
    await w.scan(token);
    await w.scansOf(cardId, 2); // the empty-board read above was a scan too

    const [hiddenId, messageLessId, visibleId] = await replyIds(cardId);
    expect((await owner().request('PUT', hiddenUrl(cardId, hiddenId as string))).statusCode).toBe(
      204,
    );

    const lostCase = async () => {
      const { res, board: entries } = await board(token);
      expect(entries.map((e) => [e.kind, e.message])).toEqual([
        ['household', 'Call us on the gate bell'],
        ['finder', 'Found him by the bakery'],
        ['household', 'He is friendly'],
      ]);
      for (const e of entries) expect(Object.keys(e).sort()).toEqual(['at', 'kind', 'message']);

      // Search the raw JSON for every private value and every row id.
      const scanIds = (await w.query('SELECT id FROM emergency_scans')).rows.map((r) => r.id);
      const ids = [first.id, second.id, hiddenId, messageLessId, visibleId, cardId, ...scanIds];
      const secrets = [
        'hidden words',
        '555 0100 hidden',
        'plain contact',
        '555 0111',
        'visible contact',
        '555 0122',
        '27.7123',
        '85.3123',
        '41.5555',
        '73.4444',
        'android', // the scan's device class
        'Person', // the seeded member names ("owner Person"), unlike every visible card field
        w.people.owner.userId,
        w.people.caretaker.userId,
        ...ids,
      ];
      for (const secret of secrets) {
        expect(res.body, `public JSON must not contain ${secret}`).not.toContain(String(secret));
      }
    };

    await lostCase(); // the pet is not lost

    // the same board when the pet is lost (F13-24)
    const row = (await owner().get('/api/sync/pull'))
      .json()
      .changes.find((c: { id: string }) => c.id === cardId);
    const update = mutation(
      w.householdId,
      'emergencyCard',
      'update',
      { isLost: true, lostSince: '2026-12-04T09:00:00Z', lostMessage: 'Please call' },
      { id: cardId, baseVersion: row.version },
    );
    expect((await pushOne(owner(), update)).status).toBe('applied');
    expect((await new ApiClient(w.api).get(publicUrl(token))).json().isLost).toBe(true);
    await lostCase();

    // Show puts the hidden one back, in its place by time.
    expect(
      (await owner().request('DELETE', hiddenUrl(cardId, hiddenId as string))).statusCode,
    ).toBe(204);
    expect((await board(token)).board.map((e) => e.message)).toEqual([
      'Call us on the gate bell',
      'hidden words',
      'Found him by the bakery',
      'He is friendly',
    ]);
  });
});

describe('QA-50 (a)(ii) the 50 newest of the merged board', () => {
  it('keeps the 50 newest of 30 notes and 30 finder messages, oldest first', async () => {
    // I-24 / I-11: the 50 newest of the merged set, returned oldest first.
    const { cardId } = await w.newCard();
    const token = await w.link(cardId);
    const base = Date.now();
    // Notes at T+0..29 s, finder messages at T+20.5..49.5 s: the 10 oldest of the merged 60 are
    // all notes, so a per-kind 25/25 split would fail. Notes 10..29 and all 30 finders remain.
    for (let i = 0; i < 30; i++) {
      await w.query(
        'INSERT INTO emergency_notes (id, card_id, author_user_id, message, at) VALUES ($1, $2, $3, $4, $5)',
        [randomUUID(), cardId, w.people.owner.userId, `note ${i}`, new Date(base + i * 1000)],
      );
      await w.query(
        'INSERT INTO emergency_replies (id, card_id, message, at) VALUES ($1, $2, $3, $4)',
        [randomUUID(), cardId, `finder ${i}`, new Date(base + 20_500 + i * 1000)],
      );
    }
    // The 2 newest replies are filtered out (hidden; no message): filtering must come before
    // the limit, or the board would hold only 48.
    await w.query(
      'INSERT INTO emergency_replies (id, card_id, message, at, hidden_at) VALUES ($1, $2, $3, $4, now())',
      [randomUUID(), cardId, 'hidden newest', new Date(base + 60_000)],
    );
    await w.query(
      'INSERT INTO emergency_replies (id, card_id, contact, at) VALUES ($1, $2, $3, $4)',
      [randomUUID(), cardId, '555 0155', new Date(base + 61_000)],
    );
    const { board: entries } = await board(token);
    expect(entries).toHaveLength(50);
    expect(entries[0]?.message).toBe('note 10');
    expect(entries[49]?.message).toBe('finder 29');
    expect(entries.filter((e) => e.kind === 'household')).toHaveLength(20);
    expect(entries.filter((e) => e.kind === 'finder')).toHaveLength(30);
    const times = entries.map((e) => Date.parse(e.at));
    expect([...times].sort((x, y) => x - y)).toEqual(times);
  });
});

describe('QA-50 (a)(iii) who may post, delete, hide and show', () => {
  it('owner and caretaker are allowed, a viewer 403, a non-member 404, no session 401', async () => {
    // I-24 / I-11: roles on all 4 routes; 401 without a session on every one.
    const { cardId } = await w.newCard();
    const token = await w.link(cardId);
    await finderReply(token, { message: 'a finder message' });
    const [replyId] = await replyIds(cardId);
    const anonymous = new ApiClient(w.api);
    const noteId = (await note(cardId, 'for the viewer test')).id;
    const ops = (who: ApiClient) => ({
      post: () => who.post(notesUrl(cardId), { message: 'hello' }),
      del: () => who.request('DELETE', `${notesUrl(cardId)}/${noteId}`),
      hide: () => who.request('PUT', hiddenUrl(cardId, replyId as string)),
      show: () => who.request('DELETE', hiddenUrl(cardId, replyId as string)),
    });

    for (const [name, call] of Object.entries(ops(anonymous))) {
      expect((await call()).statusCode, `no session: ${name}`).toBe(401);
    }
    for (const [name, call] of Object.entries(ops(w.people.viewer.client))) {
      const res = await call();
      expect(res.statusCode, `viewer: ${name}`).toBe(403);
      expect(res.json().code).toBe('forbidden');
    }
    for (const [name, call] of Object.entries(ops(w.people.outsider.client))) {
      expect((await call()).statusCode, `non-member: ${name}`).toBe(404);
    }
    // the caretaker may hide, show, post and delete the owner's note
    const c = ops(w.people.caretaker.client);
    expect((await c.hide()).statusCode).toBe(204);
    expect((await c.show()).statusCode).toBe(204);
    expect((await c.post()).statusCode).toBe(201);
    expect((await c.del()).statusCode).toBe(204); // the owner's note, written by owner
    expect((await ops(owner()).post()).statusCode).toBe(201);
    // nothing was changed by the refused callers
    expect(await countOf('emergency_notes', cardId)).toBe(2);
  });

  it('a viewer gets 403 on a card without a link, a member 404, a non-member 404', async () => {
    // I-24: check order card, then role, then link.
    const { cardId } = await w.newCard(); // no link
    const post = (who: 'owner' | 'caretaker' | 'viewer' | 'outsider') =>
      w.people[who].client.post(notesUrl(cardId), { message: 'hi' });
    expect((await post('viewer')).statusCode).toBe(403);
    expect((await post('owner')).statusCode).toBe(404);
    expect((await post('caretaker')).statusCode).toBe(404);
    expect((await post('outsider')).statusCode).toBe(404);
    expect((await owner().post(notesUrl(randomUUID()), { message: 'hi' })).statusCode).toBe(404);
  });

  it("trims the message, stores the caller as author and sends no push; a caretaker deletes the owner's note", async () => {
    // I-24: '  hi  ' is stored as 'hi'; the row's author is the caller; 0 pushes; a caretaker may
    // delete the owner's note.
    const { cardId } = await w.newCard();
    await w.link(cardId);
    const before = w.pushes.length;
    const res = await w.people.caretaker.client.post(notesUrl(cardId), { message: '  hi  ' });
    expect(res.statusCode).toBe(201);
    const created = res.json();
    expect(Object.keys(created).sort()).toEqual(['at', 'id']);
    const { rows } = await w.query('SELECT * FROM emergency_notes WHERE id = $1', [created.id]);
    expect(rows[0]).toMatchObject({
      message: 'hi',
      author_user_id: w.people.caretaker.userId,
      card_id: cardId,
    });
    await settle();
    expect(w.pushes.length).toBe(before);

    const ownerNote = await note(cardId, 'written by the owner');
    expect(
      (await w.people.caretaker.client.request('DELETE', `${notesUrl(cardId)}/${ownerNote.id}`))
        .statusCode,
    ).toBe(204);
    expect(await countOf('emergency_notes', cardId)).toBe(1);
  });

  it('rejects an empty, whitespace, 501-character and over-long padded message with 400 invalid', async () => {
    // I-24 / I-11: 400 invalid for empty after trimming or longer than 500; 500 is accepted.
    const { cardId } = await w.newCard();
    await w.link(cardId);
    // the raw message is capped at 500 before trimming (OpenAPI maxLength)
    for (const message of ['', '   ', 'x'.repeat(501), ` ${'x'.repeat(500)}`]) {
      const res = await owner().post(notesUrl(cardId), { message });
      expect(res.statusCode, `message of ${message.length}`).toBe(400);
      expect(res.json().code).toBe('invalid');
    }
    expect((await owner().post(notesUrl(cardId), { message: 'x'.repeat(500) })).statusCode).toBe(
      201,
    );
    // maxLength and char_length count code points, not UTF-16 units: 500 emoji are accepted
    expect((await owner().post(notesUrl(cardId), { message: '🐶'.repeat(500) })).statusCode).toBe(
      201,
    );
    expect((await owner().post(notesUrl(cardId), { message: '🐶'.repeat(501) })).statusCode).toBe(
      400,
    );
    expect(await countOf('emergency_notes', cardId)).toBe(2);
  });

  it("answers 404 for another card's note or reply id", async () => {
    // I-24 / I-11: a note or reply id from another card is 404 and is not touched.
    const a = await w.newCard();
    const b = await w.newCard();
    const tokenA = await w.link(a.cardId);
    await w.link(b.cardId);
    await finderReply(tokenA, { message: 'on card A' });
    const [replyA] = await replyIds(a.cardId);
    const noteA = await note(a.cardId, 'on card A');

    expect((await owner().request('DELETE', `${notesUrl(b.cardId)}/${noteA.id}`)).statusCode).toBe(
      404,
    );
    expect((await owner().request('PUT', hiddenUrl(b.cardId, replyA as string))).statusCode).toBe(
      404,
    );
    expect(
      (await owner().request('DELETE', hiddenUrl(b.cardId, replyA as string))).statusCode,
    ).toBe(404);
    // an unknown id on the right card is 404 too
    expect(
      (await owner().request('DELETE', `${notesUrl(a.cardId)}/${randomUUID()}`)).statusCode,
    ).toBe(404);
    expect(await countOf('emergency_notes', a.cardId)).toBe(1);
    const { rows } = await w.query('SELECT hidden_at FROM emergency_replies WHERE id = $1', [
      replyA,
    ]);
    expect(rows[0].hidden_at).toBeNull();
  });

  it('hide and show are idempotent, and a second hide keeps the first hidden_at', async () => {
    // I-24: a second hide keeps the row's first hidden_at; show twice is 204.
    const { cardId } = await w.newCard();
    const token = await w.link(cardId);
    await finderReply(token, { message: 'hide me twice' });
    const [replyId] = await replyIds(cardId);
    const hiddenAt = async () =>
      (await w.query('SELECT hidden_at FROM emergency_replies WHERE id = $1', [replyId])).rows[0]
        .hidden_at as Date | null;

    expect((await owner().request('PUT', hiddenUrl(cardId, replyId as string))).statusCode).toBe(
      204,
    );
    const first = await hiddenAt();
    expect(first).not.toBeNull();
    await new Promise((r) => setTimeout(r, 20));
    expect((await owner().request('PUT', hiddenUrl(cardId, replyId as string))).statusCode).toBe(
      204,
    );
    expect((await hiddenAt())?.getTime()).toBe(first?.getTime());
    expect((await board(token)).board).toEqual([]);

    for (let i = 0; i < 2; i++) {
      expect(
        (await owner().request('DELETE', hiddenUrl(cardId, replyId as string))).statusCode,
      ).toBe(204);
      expect(await hiddenAt()).toBeNull();
    }
    expect((await board(token)).board.map((e) => e.message)).toEqual(['hide me twice']);
  });

  it('hiding a message-less reply is 204 and the board is unchanged', async () => {
    // I-24: hiding a reply without a message is 204 and changes nothing public.
    const { cardId } = await w.newCard();
    const token = await w.link(cardId);
    await note(cardId, 'only note');
    await finderReply(token, { contact: '555 0133' });
    const [replyId] = await replyIds(cardId);
    const before = (await board(token)).board;
    expect((await owner().request('PUT', hiddenUrl(cardId, replyId as string))).statusCode).toBe(
      204,
    );
    expect((await board(token)).board).toEqual(before);
    expect(before.map((e) => e.message)).toEqual(['only note']);
  });
});

describe('QA-50 (a)(iv, v) the limit of 50 notes', () => {
  it('10 concurrent posts at 45 notes leave exactly 50: 5 created, 5 boardFull', async () => {
    // I-24: the lock on the token row keeps concurrent posts from going past 50.
    const { cardId } = await w.newCard();
    await w.link(cardId);
    await seedNotes(cardId, 45);
    const results = await Promise.all(
      Array.from({ length: 10 }, (_, i) =>
        (i % 2 ? owner() : w.people.caretaker.client).post(notesUrl(cardId), {
          message: `racer ${i}`,
        }),
      ),
    );
    const codes = results.map((r) => r.statusCode);
    expect(codes.filter((c) => c === 201)).toHaveLength(5);
    expect(codes.filter((c) => c === 409)).toHaveLength(5);
    expect(await countOf('emergency_notes', cardId)).toBe(50);
  });

  it('the 51st note is 409 boardFull and nothing is stored', async () => {
    // I-24 / I-11: 409 boardFull for the 51st note on a link.
    const { cardId } = await w.newCard();
    await w.link(cardId);
    await seedNotes(cardId, 50);
    const res = await owner().post(notesUrl(cardId), { message: 'one too many' });
    expect(res.statusCode).toBe(409);
    expect(res.json().code).toBe('boardFull');
    expect(await countOf('emergency_notes', cardId)).toBe(50);
    // deleting one makes room
    const { rows } = await w.query('SELECT id FROM emergency_notes WHERE card_id = $1 LIMIT 1', [
      cardId,
    ]);
    expect((await owner().request('DELETE', `${notesUrl(cardId)}/${rows[0].id}`)).statusCode).toBe(
      204,
    );
    expect((await owner().post(notesUrl(cardId), { message: 'now it fits' })).statusCode).toBe(201);
  });
});

describe('QA-50 (a)(vi) listEmergencyActivity', () => {
  it('lists notes newest first without an author, every reply with hidden, to a viewer too', async () => {
    // I-24 / I-11: notes newest first, at most 50, no author; replies carry `hidden`; the
    // hidden reply keeps contact and location; any member including a viewer reads it.
    const { cardId } = await w.newCard();
    const token = await w.link(cardId);
    const oldest = await note(cardId, 'first note');
    const newest = await note(cardId, 'second note');
    await finderReply(token, {
      message: 'to be hidden',
      contact: '555 0144',
      location: { lat: 12.3456, lng: 65.4321, accuracyM: 5 },
    });
    w.advance(1000);
    await finderReply(token, { message: 'stays visible' });
    const [hiddenId] = await replyIds(cardId);
    expect((await owner().request('PUT', hiddenUrl(cardId, hiddenId as string))).statusCode).toBe(
      204,
    );

    const asOwner = await activity(cardId, 'owner');
    expect(asOwner.notes.map((n: { id: string }) => n.id)).toEqual([newest.id, oldest.id]);
    for (const n of asOwner.notes) expect(Object.keys(n).sort()).toEqual(['at', 'id', 'message']);
    expect(JSON.stringify(asOwner.notes)).not.toContain(w.people.owner.userId);
    const byMessage = Object.fromEntries(
      asOwner.replies.map((r: { message: string }) => [r.message, r]),
    );
    expect(byMessage['to be hidden']).toMatchObject({
      hidden: true,
      contact: '555 0144',
      location: { lat: 12.3456, lng: 65.4321, accuracyM: 5 },
    });
    expect(byMessage['stays visible'].hidden).toBe(false);
    expect(await activity(cardId, 'viewer')).toEqual(asOwner);
    expect(
      (await w.people.outsider.client.get(`/api/emergency/${cardId}/activity`)).statusCode,
    ).toBe(404);
  });

  it('lists at most 50 notes', async () => {
    const { cardId } = await w.newCard();
    await w.link(cardId);
    await seedNotes(cardId, 50);
    const { notes } = await activity(cardId);
    expect(notes).toHaveLength(50);
    expect(notes[0].message).toBe('seed 49');
  });
});

describe('QA-50 (a)(vii) cli regenerate-links', () => {
  it('gives a lost and a not-lost card a new token and empties scans, replies and notes; prints no token or URL', async () => {
    // I-24 (F13-08): every link is regenerated, lost or not; one count is printed.
    const lost = await w.newCard();
    const calm = await w.newCard();
    const revoked = await w.newCard();
    await w.link(revoked.cardId);
    expect(
      (await owner().request('DELETE', `/api/emergency/${revoked.cardId}/link`)).statusCode,
    ).toBe(204);
    const tokens = { lost: await w.link(lost.cardId), calm: await w.link(calm.cardId) };
    const row = (await owner().get('/api/sync/pull'))
      .json()
      .changes.find((c: { id: string }) => c.id === lost.cardId);
    const update = mutation(
      w.householdId,
      'emergencyCard',
      'update',
      { isLost: true, lostSince: '2026-12-04T09:00:00Z', lostMessage: 'Please call' },
      { id: lost.cardId, baseVersion: row.version },
    );
    expect((await pushOne(owner(), update)).status).toBe('applied');
    for (const [cardId, token] of [
      [lost.cardId, tokens.lost],
      [calm.cardId, tokens.calm],
    ] as const) {
      await w.scan(token);
      await w.scansOf(cardId, 1);
      await finderReply(token, { message: 'old finder message' });
      await note(cardId, 'old note');
      await w.query(
        'INSERT INTO emergency_seen (card_id, user_id, seen_at) VALUES ($1, $2, now())',
        [cardId, w.people.owner.userId],
      );
    }
    const hashes = async () =>
      Object.fromEntries(
        (
          await w.query("SELECT card_id, encode(token_hash, 'hex') AS h FROM emergency_tokens")
        ).rows.map((r) => [r.card_id, r.h]),
      );
    const before = await hashes();

    const { stdout, stderr } = await run(
      process.execPath,
      ['--import', 'tsx', 'src/cli/index.ts', 'regenerate-links'],
      {
        cwd: apiDir,
        env: {
          ...process.env,
          NODE_ENV: 'test',
          DATABASE_URL: w.database.url,
          BETTER_AUTH_SECRET: 'test-secret-test-secret-test-secret-123',
          APP_ORIGIN: 'http://localhost:5173',
          EMERGENCY_LINK_KEY: newLinkKey(),
          OTEL_SDK_DISABLED: 'true',
        },
      },
    );
    const total = Number(
      (await w.query('SELECT count(*)::int AS n FROM emergency_tokens')).rows[0].n,
    );
    expect(stdout.trim()).toBe(`regenerated ${total} links`);
    expect(total).toBeGreaterThanOrEqual(2);
    // a revoked link is not brought back
    expect(await countOf('emergency_tokens', revoked.cardId)).toBe(0);
    for (const secret of [tokens.lost, tokens.calm, '/e/', 'http']) {
      expect(stdout + stderr).not.toContain(secret);
    }

    const after = await hashes();
    for (const cardId of [lost.cardId, calm.cardId]) {
      expect(after[cardId]).not.toBe(before[cardId]);
      for (const table of [
        'emergency_scans',
        'emergency_replies',
        'emergency_notes',
        'emergency_seen',
      ]) {
        expect(await countOf(table, cardId), `${table} of ${cardId}`).toBe(0);
      }
    }
    // the old tags stop working; the card's scan notice is reset; no push is sent because the CLI never builds a push sender
    expect((await new ApiClient(w.api).get(publicUrl(tokens.lost))).statusCode).toBe(404);
    expect((await new ApiClient(w.api).get(publicUrl(tokens.calm))).statusCode).toBe(404);
    const { rows } = await w.query(
      'SELECT scan_notified_at, token_ciphertext FROM emergency_tokens WHERE card_id = ANY($1)',
      [[lost.cardId, calm.cardId]],
    );
    for (const r of rows) {
      expect(r.scan_notified_at).toBeNull();
      expect(r.token_ciphertext).not.toBeNull(); // the key was set
    }
  }, 60_000);
});
