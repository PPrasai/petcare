import { expect } from '@playwright/test';
import type { Page } from '@playwright/test';
import { addPet, signUp, waitSynced } from './app';

/** The page clock of the list specs (INC-petcare-001 RPL-09): Thursday 17 December 2026, 12:00 UTC. */
export const FIXED = new Date('2026-12-17T12:00:00Z');

/** A UUID v7 (the server validates ids as such). */
export function uuid7(): string {
  const hex = Date.now().toString(16).padStart(12, '0');
  const random = crypto.getRandomValues(new Uint8Array(10));
  const r = Array.from(random, (b) => b.toString(16).padStart(2, '0')).join('');
  const variant = ((parseInt(r.slice(4, 6), 16) & 0x3f) | 0x80).toString(16).padStart(2, '0');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-7${r.slice(0, 3)}-${variant}${r.slice(6, 8)}-${r.slice(8, 20)}`;
}

export interface Seed {
  type: string;
  fields: Record<string, unknown>;
  id?: string;
}

const once = (date: string, time: string) => ({
  tz: 'UTC',
  kind: 'once',
  startOn: date,
  times: [time],
});

/** A one-off reminder on a pet (a task due at `date` `time`, account time zone UTC). */
export const reminder = (petId: string, title: string, date: string, time = '09:00'): Seed => ({
  type: 'reminder',
  fields: { petId, title, schedule: once(date, time), active: true },
});

/** A daily routine (walks) with one or more times from `startOn`. */
export const routine = (
  petId: string,
  title: string,
  times: string[],
  startOn: string,
  kind: 'daily' | 'once' = 'daily',
): Seed => ({
  type: 'careRoutine',
  fields: {
    petId,
    kind: 'walk',
    title,
    active: true,
    schedule: { tz: 'UTC', kind, startOn, times },
  },
});

/** A logged walk, an entry of Recent activity and of the Done list. */
export const walkLog = (petId: string, at: string, minutes = 20): Seed => ({
  type: 'careLog',
  fields: { petId, kind: 'walk', occurredAt: at, durationMin: minutes },
});

/** A tick of one occurrence of a routine. */
export const completion = (
  petId: string,
  routineId: string,
  occurrenceAt: string,
  completedAt: string,
  skipped = false,
): Seed => ({
  type: 'careCompletion',
  fields: { routineId, petId, occurrenceAt, completedAt, skipped },
});

/** Pushes records to the server as the signed-in user; returns their ids. */
export async function push(page: Page, seeds: Seed[]): Promise<string[]> {
  const me = await (await page.request.get('/api/me')).json();
  const ids = seeds.map((s) => s.id ?? uuid7());
  const chunk = 25;
  for (let i = 0; i < seeds.length; i += chunk) {
    const res = await page.request.post('/api/sync/push', {
      headers: { origin: new URL(page.url()).origin },
      data: {
        clientId: uuid7(),
        mutations: seeds.slice(i, i + chunk).map((s, j) => ({
          mutationId: uuid7(),
          type: s.type,
          id: ids[i + j],
          householdId: me.households[0].id,
          op: 'create',
          baseVersion: 0,
          fields: s.fields,
          clientTime: new Date().toISOString(),
        })),
      },
    });
    expect(res.status()).toBe(200);
  }
  return ids;
}

/** The pets of the account, by name. */
export async function petIds(page: Page): Promise<Record<string, string>> {
  const pull = await (await page.request.get('/api/sync/pull')).json();
  const out: Record<string, string> = {};
  for (const c of pull.changes as { type: string; id: string; data: { name?: string } }[]) {
    if (c.type === 'pet' && c.data.name) out[c.data.name] = c.id;
  }
  return out;
}

/**
 * Signs up with the page clock fixed, adds the pets and waits until they are on the server. The
 * records of the test are then pushed with `push` and the page reloaded (`pull`) to take them in.
 */
export async function startList(page: Page, label: string, pets: string[] = ['Momo']) {
  await page.clock.install({ time: FIXED });
  await signUp(page, label);
  for (const name of pets) await addPet(page, name);
  await waitSynced(page);
  return petIds(page);
}

/** Reloads so this device pulls what `push` put on the server. */
export async function pull(page: Page, path = '/') {
  await page.goto(path);
  await expect(page.getByRole('navigation', { name: 'Main' }).first()).toBeAttached();
}
