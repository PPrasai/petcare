import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createEmergencyWorld, settle, UA } from './support/emergency-world';
import type { EmergencyWorld } from './support/emergency-world';

// CON-petcare-003 I-23, first half (QA-47): scan pushes are throttled to one an hour per card and
// go to every member with push on; every finder reply sends one.
let w: EmergencyWorld;
beforeAll(async () => {
  w = await createEmergencyWorld();
});
afterAll(async () => {
  await w.close();
});
beforeEach(() => {
  w.pushes.length = 0;
});

const endpoints = () => w.pushes.map((p) => p.endpoint.split('/').pop()).sort();

describe('emergency notifications (I-23)', () => {
  it('sends one scan push per opted-in member for scans within an hour, then again after', async () => {
    const { cardId, petId } = await w.newCard();
    const token = await w.link(cardId);

    await w.scan(token, { userAgent: UA.iphone });
    await vi.waitFor(() => expect(w.pushes).toHaveLength(2));
    await w.scan(token);
    await w.scansOf(cardId, 2);
    await settle();
    expect(endpoints()).toEqual(['caretaker', 'owner']); // the viewer has push off
    expect(w.pushes[0]?.payload).toEqual({
      title: "Someone opened Momo's tag",
      body: 'iPhone · 10:00',
      url: `/emergency?pet=${petId}`,
      tag: `emergency-scan-${petId}`,
    });

    w.advance(61 * 60_000);
    await w.scan(token);
    await vi.waitFor(() => expect(w.pushes).toHaveLength(4));
  });

  it('concurrent scans send at most one push', async () => {
    const { cardId } = await w.newCard();
    const token = await w.link(cardId);
    await Promise.all(Array.from({ length: 8 }, () => w.scan(token)));
    await w.scansOf(cardId, 8);
    await settle();
    expect(endpoints()).toEqual(['caretaker', 'owner']);
  });

  it('a new link resets the throttle', async () => {
    const { cardId } = await w.newCard();
    await w.scan(await w.link(cardId));
    await vi.waitFor(() => expect(w.pushes).toHaveLength(2));
    await w.scan(await w.link(cardId));
    await vi.waitFor(() => expect(w.pushes).toHaveLength(4));
  });

  it('every reply sends one push per opted-in member', async () => {
    const { cardId, petId } = await w.newCard();
    const token = await w.link(cardId);
    const reply = (body: unknown) =>
      w.api.app.inject({
        method: 'POST',
        url: `/api/public/emergency/${token}/reply`,
        headers: { 'content-type': 'application/json' },
        payload: JSON.stringify(body),
      });

    const long = `Found her near the park gate. ${'x'.repeat(100)}`;
    expect((await reply({ message: long })).statusCode).toBe(204);
    expect((await reply({ location: { lat: 27.7, lng: 85.3 } })).statusCode).toBe(204);
    expect(endpoints()).toEqual(['caretaker', 'caretaker', 'owner', 'owner']);
    expect(w.pushes[0]?.payload).toEqual({
      title: "Momo's finder sent a message",
      body: long.slice(0, 80),
      url: `/emergency?pet=${petId}`,
      tag: `emergency-reply-${petId}`,
    });
    expect(w.pushes[3]?.payload.body).toBe('Location shared');

    // DIS-petcare-011: without a message, the body says what was sent.
    w.pushes.length = 0;
    expect((await reply({ contact: '+1 555 0199' })).statusCode).toBe(204);
    expect(
      (await reply({ contact: 'a@b.co', location: { lat: 27.7, lng: 85.3 } })).statusCode,
    ).toBe(204);
    expect(w.pushes.map((p) => p.payload.body)).toEqual([
      'Contact shared',
      'Contact shared',
      'Location and contact shared',
      'Location and contact shared',
    ]);
  });
});
