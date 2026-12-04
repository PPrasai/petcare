import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { ApiClient } from './support/api-client';
import { createEmergencyWorld } from './support/emergency-world';
import type { EmergencyWorld } from './support/emergency-world';
import { createTestApp } from './support/test-app';
import { testConfig } from './support/test-config';

// CON-petcare-001 I-10, reply half (QA-47): a finder reply needs at least one of message, contact
// and location, and no unknown property; strings are trimmed; a revoked token gets 404.
let w: EmergencyWorld;
let cardId: string;
let token: string;
beforeAll(async () => {
  w = await createEmergencyWorld();
  ({ cardId } = await w.newCard());
  token = await w.link(cardId);
});
afterAll(async () => {
  await w.close();
});

const reply = (body: unknown, to = token) =>
  w.api.app.inject({
    method: 'POST',
    url: `/api/public/emergency/${to}/reply`,
    headers: { 'content-type': 'application/json' },
    payload: JSON.stringify(body),
  });
const activity = async () =>
  (await w.people.owner.client.get(`/api/emergency/${cardId}/activity`)).json();

describe('finder replies (I-10)', () => {
  it.each([
    [{}],
    [{ message: '   ', contact: '' }],
    [{ message: 'hi', extra: 1 }],
    [{ location: { lat: 91, lng: 0 } }],
    [{ location: { lat: 1 } }],
    [{ message: 'x'.repeat(501) }],
    [{ contact: 'x'.repeat(101) }],
  ])('rejects %j with 400 invalid', async (body) => {
    const res = await reply(body);
    expect(res.statusCode).toBe(400);
    expect(res.json().code).toBe('invalid');
  });

  it('stores a trimmed reply, the location rounded, and lists it newest first', async () => {
    expect(
      (await reply({ message: '  Found her at the gate  ', contact: ' 555 0199 ' })).statusCode,
    ).toBe(204);
    w.advance(1000); // the clock is fixed: the second reply is the newer one
    expect(
      (await reply({ location: { lat: 27.712345678, lng: 85.312345678, accuracyM: 12.6 } }))
        .statusCode,
    ).toBe(204);

    const { replies } = await activity();
    expect(replies).toHaveLength(2);
    const [located, written] = replies;
    expect(written).toMatchObject({
      message: 'Found her at the gate',
      contact: '555 0199',
      location: null,
    });
    expect(located).toMatchObject({
      message: null,
      contact: null,
      location: { lat: 27.7123, lng: 85.3123, accuracyM: 13 },
    });
  });

  it('members can read the activity; an outsider gets 404', async () => {
    expect((await w.people.viewer.client.get(`/api/emergency/${cardId}/activity`)).statusCode).toBe(
      200,
    );
    expect(
      (await w.people.outsider.client.get(`/api/emergency/${cardId}/activity`)).statusCode,
    ).toBe(404);
  });

  it('a reply to an unknown or revoked token gets 404', async () => {
    expect((await reply({ message: 'hi' }, 'A'.repeat(43))).statusCode).toBe(404);
    await w.people.owner.client.request('DELETE', `/api/emergency/${cardId}/link`);
    expect((await reply({ message: 'hi' })).statusCode).toBe(404);
  });
});

// CON-petcare-001 I-07, the v0.2.0 row: finder replies, 5 an hour per IP, then 429.
describe('reply rate limit', () => {
  it('allows 5 replies an hour per IP and then answers 429', async () => {
    const strict = await createTestApp(
      testConfig({
        DATABASE_URL: w.database.url,
        REDIS_URL: inject('redisUrl'),
        REDIS_KEY_PREFIX: `reply-limit-${randomUUID()}:`,
      }),
    );
    try {
      const client = new ApiClient(strict, undefined, '203.0.113.88');
      const statuses: number[] = [];
      for (let i = 0; i < 6; i++) {
        const res = await client.post(`/api/public/emergency/${'A'.repeat(43)}/reply`, {
          message: 'hi',
        });
        statuses.push(res.statusCode);
      }
      expect(statuses).toEqual([404, 404, 404, 404, 404, 429]);
      // Another address has its own bucket.
      const other = new ApiClient(strict, undefined, '203.0.113.89');
      expect(
        (await other.post(`/api/public/emergency/${'A'.repeat(43)}/reply`, { message: 'hi' }))
          .statusCode,
      ).toBe(404);
    } finally {
      await strict.close();
    }
  });
});
