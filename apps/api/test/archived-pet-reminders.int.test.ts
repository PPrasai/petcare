import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createEmergencyWorld, settle } from './support/emergency-world';
import type { EmergencyWorld } from './support/emergency-world';
import { mutation, pushOne } from './support/sync-helpers';

// CON-petcare-003 I-27 (QA-55 reminder part): archived pets have no scheduled notifications and
// no calendar events; every pet change re-derives; finder scan pushes are not reminders.
let w: EmergencyWorld;
beforeAll(async () => {
  w = await createEmergencyWorld();
});
afterAll(async () => {
  await w.close();
});

const owner = () => w.people.owner.client;
const schedule = { tz: 'UTC', kind: 'daily', startOn: '2026-01-01', times: ['08:00'] };

interface Pet {
  petId: string;
  sources: {
    medication: string;
    vaccination: string;
    reminder: string;
    vetVisit: string;
    routine: string;
  };
  household: string;
}

async function must(type: string, fields: Record<string, unknown>): Promise<string> {
  const m = mutation(w.householdId, type, 'create', fields);
  const result = await pushOne(owner(), m);
  expect(result.status, JSON.stringify(result.error)).toBe('applied');
  return m.id;
}

async function newPet(name: string): Promise<Pet> {
  const petId = await must('pet', { name, species: 'dog' });
  return {
    petId,
    sources: {
      medication: await must('medication', { petId, name: 'Pill', schedule }),
      vaccination: await must('vaccination', {
        petId,
        vaccineName: 'Rabies',
        givenOn: '2026-01-10',
        nextDueOn: '2026-12-20',
      }),
      reminder: await must('reminder', { petId, title: 'Pet walk', schedule, active: true }),
      vetVisit: await must('vetVisit', {
        petId,
        visitedOn: '2026-11-01',
        followUpOn: '2026-12-15',
      }),
      routine: await must('careRoutine', {
        petId,
        kind: 'walk',
        title: 'Morning walk',
        schedule,
        active: true,
      }),
    },
    household: await must('reminder', { title: `Household ${name}`, schedule, active: true }),
  };
}

const rowsFor = async (sourceIds: string[]) =>
  (
    await w.query(
      'SELECT source_id, body FROM scheduled_notifications WHERE source_id = ANY($1) AND sent_at IS NULL',
      [sourceIds],
    )
  ).rows as { source_id: string; body: string }[];
const petRows = (pet: Pet) => rowsFor(Object.values(pet.sources));
const bySource = (rows: { source_id: string }[]) => new Set(rows.map((r) => r.source_id));

async function patchPet(petId: string, fields: Record<string, unknown>, baseVersion: number) {
  const result = await pushOne(
    owner(),
    mutation(w.householdId, 'pet', 'update', fields, { id: petId, baseVersion }),
  );
  expect(result.status, JSON.stringify(result.error)).toBe('applied');
  return result.record?.version ?? baseVersion + 1;
}

/** A fresh feed link has a new token, so its cache key is new: every read builds the feed. */
async function freshFeed(): Promise<string> {
  const { url } = (await owner().post('/api/calendar/link')).json() as { url: string };
  const res = await owner().get(new URL(url).pathname);
  expect(res.statusCode).toBe(200);
  return res.body;
}

describe('archived pets stop reminders (I-27)', () => {
  it('removes unsent rows and feed events on archive, rebuilds them on restore', async () => {
    const pet = await newPet('Archie');
    const all = Object.values(pet.sources);
    expect(bySource(await petRows(pet))).toEqual(new Set(all));
    const householdBefore = await rowsFor([pet.household]);
    expect(householdBefore.length).toBeGreaterThan(0);
    const feedBefore = await freshFeed();
    expect(feedBefore).toContain('(Archie)');
    expect(feedBefore).toContain(`Household Archie`);

    const version = await patchPet(
      pet.petId,
      { archivedAt: '2026-12-04T10:00:00Z', archivedReason: 'rehomed' },
      1,
    );
    expect(await petRows(pet)).toHaveLength(0);
    const feedArchived = await freshFeed();
    expect(feedArchived).not.toContain('(Archie)');
    expect(feedArchived).toContain('Household Archie'); // a household reminder is unaffected
    expect(await rowsFor([pet.household])).toHaveLength(householdBefore.length);

    // The nightly extension creates none for an archived pet, even after a source changes.
    await w.api.app.notifications.extend();
    expect(await petRows(pet)).toHaveLength(0);
    const lateMed = await must('medication', { petId: pet.petId, name: 'Late', schedule });
    expect(await rowsFor([lateMed])).toHaveLength(0);
    await w.api.app.notifications.extend();
    expect(await rowsFor([lateMed])).toHaveLength(0);

    await patchPet(pet.petId, { archivedAt: null, archivedReason: null }, version);
    expect(bySource(await rowsFor([...all, lateMed]))).toEqual(new Set([...all, lateMed]));
    expect(await freshFeed()).toContain('(Archie)');
  });

  it('treats any archive reason as archived (deceased too)', async () => {
    const pet = await newPet('Gone');
    await patchPet(
      pet.petId,
      { archivedAt: '2026-12-04T10:00:00Z', archivedReason: 'deceased', passedOn: '2026-12-03' },
      1,
    );
    expect(await petRows(pet)).toHaveLength(0);
    expect(await freshFeed()).not.toContain('(Gone)');
  });

  it('re-derives on any pet update: a rename refreshes the body of unsent rows', async () => {
    const pet = await newPet('Before');
    expect((await petRows(pet)).every((r) => r.body === 'Before')).toBe(true);
    await patchPet(pet.petId, { name: 'After' }, 1);
    const rows = await petRows(pet);
    expect(rows.length).toBeGreaterThan(0);
    expect(rows.every((r) => r.body.startsWith('After'))).toBe(true);
  });

  it('re-derives when a re-sent pet create is applied as an update', async () => {
    const pet = await newPet('Twice');
    await w.query('DELETE FROM scheduled_notifications WHERE source_id = ANY($1)', [
      Object.values(pet.sources),
    ]);
    const again = await pushOne(
      owner(),
      mutation(
        w.householdId,
        'pet',
        'create',
        { name: 'Twice 2', species: 'dog' },
        { id: pet.petId },
      ),
    );
    expect(['applied', 'merged'], JSON.stringify(again.error)).toContain(again.status);
    expect(bySource(await petRows(pet))).toEqual(new Set(Object.values(pet.sources)));
  });
});

describe('finder alerts are not reminders (I-27)', () => {
  it('still sends the scan push for an archived pet whose link is active', async () => {
    const { petId, cardId } = await w.newCard();
    const token = await w.link(cardId);
    await patchPet(petId, { archivedAt: '2026-12-04T09:00:00Z', archivedReason: 'deceased' }, 1);
    w.pushes.length = 0;
    expect(await w.scan(token)).toBe(200);
    await vi.waitFor(() => expect(w.pushes.length).toBeGreaterThanOrEqual(1));
    await settle();
    expect(w.pushes.map((p) => p.endpoint.split('/').pop()).sort()).toEqual(['caretaker', 'owner']);
  });
});
