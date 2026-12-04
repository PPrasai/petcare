import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createEmergencyWorld, settle, UA } from './support/emergency-world';
import type { EmergencyWorld } from './support/emergency-world';

// CON-petcare-003 I-22 (QA-47): a public card GET records one scan per IP and token in 10 min,
// the photo GET none, and Postgres never holds an IP or a User-Agent string.
let w: EmergencyWorld;
beforeAll(async () => {
  w = await createEmergencyWorld();
});
afterAll(async () => {
  await w.close();
});

describe('emergency scans (I-22)', () => {
  it('records a scan with its device class, once per IP within 10 minutes', async () => {
    const { cardId } = await w.newCard();
    const token = await w.link(cardId);

    expect(await w.scan(token, { ip: '203.0.113.200', userAgent: UA.iphone })).toBe(200);
    await w.scansOf(cardId, 1);
    expect(await w.scan(token, { ip: '203.0.113.200', userAgent: UA.iphone })).toBe(200);
    await settle();
    expect(await w.scansOf(cardId)).toBe(1);

    // Another IP counts.
    expect(await w.scan(token, { ip: '203.0.113.201', userAgent: UA.android })).toBe(200);
    await w.scansOf(cardId, 2);

    const res = await w.people.owner.client.get(`/api/emergency/${cardId}/activity`);
    expect(res.statusCode).toBe(200);
    const activity = res.json();
    expect(activity.scanCount).toBe(2);
    expect(activity.scans.map((s: { device: string }) => s.device).sort()).toEqual([
      'android',
      'iphone',
    ]);
  });

  it('does not record a scan for the photo GET, an unknown token or a revoked one', async () => {
    const { cardId } = await w.newCard();
    const token = await w.link(cardId);
    await w.api.app.inject({ method: 'GET', url: `/api/public/emergency/${token}/photo` });
    expect(await w.scan('A'.repeat(43))).toBe(404);
    await settle();
    expect(await w.scansOf(cardId)).toBe(0);

    await w.people.owner.client.request('DELETE', `/api/emergency/${cardId}/link`);
    expect(await w.scan(token)).toBe(404);
    await settle();
    expect(await w.scansOf(cardId)).toBe(0);
  });

  it('keeps no IP address or User-Agent string anywhere in Postgres', async () => {
    const { cardId } = await w.newCard();
    const token = await w.link(cardId);
    const ip = '192.0.2.77';
    const userAgent = `${UA.android} MARKER-UA-4471`;
    expect(await w.scan(token, { ip, userAgent })).toBe(200);
    await w.scansOf(cardId, 1);

    // Every text-like column of every table in the schema.
    const columns = await w.query(
      `SELECT table_name, column_name FROM information_schema.columns
        WHERE table_schema = current_schema()
          AND data_type IN ('text', 'character varying', 'jsonb', 'json', 'inet', 'USER-DEFINED')`,
    );
    for (const { table_name, column_name } of columns.rows) {
      const hit = await w.query(
        `SELECT 1 FROM "${table_name}" WHERE "${column_name}"::text LIKE $1 OR "${column_name}"::text LIKE $2 LIMIT 1`,
        [`%${ip}%`, '%MARKER-UA-4471%'],
      );
      expect(hit.rowCount, `${table_name}.${column_name}`).toBe(0);
    }
  });
});
