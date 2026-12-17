import { expect } from '@playwright/test';
import type { Browser, Page } from '@playwright/test';
import { appBaseURL } from './base-url';

let counter = 0;
export const uniqueEmail = (label: string) => `${label}-${Date.now()}-${counter++}@example.test`;

/** Creates an account through the sign-up page and waits for the signed-in shell. */
export async function signUp(page: Page, label = 'e2e') {
  const email = uniqueEmail(label);
  // Sign-up is limited to 5 a minute per client IP; each test pretends to be its own client.
  const octet = () => Math.floor(Math.random() * 250) + 1;
  await page.context().setExtraHTTPHeaders({ 'x-forwarded-for': `198.51.${octet()}.${octet()}` });
  await page.goto('/sign-up');
  await page.getByLabel('Your name').fill(`${label} Person`);
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password', { exact: true }).fill('correct-horse-battery');
  await page.getByLabel('Repeat password', { exact: true }).fill('correct-horse-battery');
  await page.getByRole('button', { name: 'Create account' }).click();
  await expect(page.getByRole('navigation', { name: 'Main' })).toBeVisible();
  return email;
}

export async function addPet(page: Page, name: string) {
  await page.getByRole('link', { name: 'Home', exact: true }).first().click();
  await page.getByRole('link', { name: 'Add a pet' }).first().click();
  await page.getByLabel('Name', { exact: true }).fill(name);
  await page.getByRole('button', { name: 'Save pet' }).click();
  await expect(page.getByRole('heading', { level: 1, name })).toBeVisible();
}

/** A UUID v7 (the server validates ids as such). */
function uuid7(): string {
  const hex = Date.now().toString(16).padStart(12, '0');
  const random = crypto.getRandomValues(new Uint8Array(10));
  const r = Array.from(random, (b) => b.toString(16).padStart(2, '0')).join('');
  const variant = ((parseInt(r.slice(4, 6), 16) & 0x3f) | 0x80).toString(16).padStart(2, '0');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-7${r.slice(0, 3)}-${variant}${r.slice(6, 8)}-${r.slice(8, 20)}`;
}

export interface ReminderInput {
  title: string;
  /** The type chip to press first; the sheet starts on Walk. Pressing one renames the reminder. */
  type?: 'Walk' | 'Medication' | 'Grooming' | 'Vet visit' | 'Weigh-in' | 'Other';
  repeat?: 'Once' | 'Daily' | 'Weekly' | 'Monthly' | 'Every N days' | 'Yearly';
  time?: string;
  /** Who is reminded; the sheet starts on Everyone. */
  who?: 'Everyone' | 'Just me';
  time2?: string;
  /** For Once and Monthly; defaults to the sheet's own date (today). */
  date?: string;
  /** For Once: that many days before the sheet's own date (today). */
  daysAgo?: number;
  /** For Weekly, as shown on the chips (Mon ... Sun). */
  days?: string[];
}

/** On a pet's Care tab: opens "New reminder", fills it and saves. */
export async function addReminder(page: Page, r: ReminderInput) {
  await page.getByRole('button', { name: /^Add a reminder for/ }).click();
  const sheet = page.getByRole('dialog', { name: 'New reminder' });
  if (r.type) {
    await sheet
      .getByRole('group', { name: 'What to remind about' })
      .getByRole('button', { name: r.type, exact: true })
      .click();
  }
  await sheet.getByLabel('Reminder name').fill(r.title);
  if (r.repeat) {
    await sheet
      .getByRole('group', { name: 'Repeat' })
      .getByRole('button', { name: r.repeat, exact: true })
      .click();
  }
  for (const day of r.days ?? []) {
    await sheet
      .getByRole('group', { name: 'Days of the week' })
      .getByRole('button', { name: day, exact: true })
      .click();
  }
  if (r.date) {
    await sheet.getByLabel(r.repeat && r.repeat !== 'Once' ? 'Starting' : 'Date').fill(r.date);
  }
  if (r.daysAgo) {
    const field = sheet.getByLabel('Date');
    const today = await field.inputValue();
    const past = new Date(Date.parse(`${today}T00:00:00Z`) - r.daysAgo * 86_400_000);
    await field.fill(past.toISOString().slice(0, 10));
  }
  if (r.time) await sheet.getByLabel('Time', { exact: true }).fill(r.time);
  if (r.who) {
    const who = sheet
      .getByRole('group', { name: 'Remind', exact: true })
      .getByRole('button', { name: r.who });
    await who.click();
    await expect(who).toHaveAttribute('aria-pressed', 'true');
  }
  if (r.time2) await sheet.getByLabel('Second time (optional)').fill(r.time2);
  await sheet.getByRole('button', { name: 'Save reminder' }).click();
  await expect(sheet).toBeHidden();
}

/**
 * Puts a care routine on the server for the account's first pet, as an increment-1 client would
 * have made it (the app no longer creates routines), and reloads so this device pulls it. It
 * starts today, daily at 00:01, so it is overdue now.
 */
export async function pushRoutine(
  page: Page,
  routine: { title: string; kind: 'feeding' | 'walk' | 'grooming'; startDaysAgo?: number },
) {
  await waitSynced(page);
  const me = await (await page.request.get('/api/me')).json();
  const pull = await (await page.request.get('/api/sync/pull')).json();
  const pet = pull.changes.find((c: { type: string }) => c.type === 'pet');
  // The account's own time zone (UTC unless changed), not the machine's: the app lists a task on
  // the calendar day it has in that zone, so a routine in another zone can fall on yesterday.
  const tz: string = me.preferences?.timeZone ?? 'UTC';
  const startMs = Date.now() - (routine.startDaysAgo ?? 0) * 86_400_000;
  const today = new Date(startMs).toLocaleDateString('en-CA', { timeZone: tz });
  const res = await page.request.post('/api/sync/push', {
    headers: { origin: new URL(page.url()).origin },
    data: {
      clientId: uuid7(),
      mutations: [
        {
          mutationId: uuid7(),
          type: 'careRoutine',
          id: uuid7(),
          householdId: me.households[0].id,
          op: 'create',
          baseVersion: 0,
          fields: {
            petId: pet.id,
            kind: routine.kind,
            title: routine.title,
            active: true,
            schedule: { tz, kind: 'daily', startOn: today, times: ['00:01'] },
          },
          clientTime: new Date().toISOString(),
        },
      ],
    },
  });
  expect(res.status()).toBe(200);
  await page.reload();
}

/** The changes waiting in every local user database's outbox, read from IndexedDB itself. */
const outboxCount = () =>
  (async () => {
    const names = (await indexedDB.databases())
      .map((d) => d.name ?? '')
      .filter((n) => n.startsWith('petcare-u-'));
    let total = 0;
    for (const name of names) {
      total += await new Promise<number>((resolve, reject) => {
        const open = indexedDB.open(name);
        open.onerror = () => reject(open.error);
        open.onsuccess = () => {
          const db = open.result;
          if (!db.objectStoreNames.contains('outbox')) {
            db.close();
            resolve(0);
            return;
          }
          const count = db.transaction('outbox').objectStore('outbox').count();
          count.onerror = () => reject(count.error);
          count.onsuccess = () => {
            db.close();
            resolve(count.result);
          };
        };
      });
    }
    return total;
  })();

/**
 * Waits until nothing is waiting to sync. The pill alone is not proof (DEF-014): it is recounted
 * after a write without being awaited, so right after a "Saved." toast it can still show an old 0.
 * The outbox row is written in the same transaction as the record, so the database count is not
 * stale, and it reaches 0 only when the server has taken the change.
 */
export async function waitSynced(page: Page) {
  await expect.poll(() => page.evaluate(outboxCount), { timeout: 15_000 }).toBe(0);
  await expect(page.getByTestId('pending-count')).toHaveAttribute('data-count', '0', {
    timeout: 15_000,
  });
}

export async function userId(page: Page): Promise<string> {
  const res = await page.request.get('/api/me');
  return (await res.json()).user.id as string;
}

/**
 * Opens a disclosure by its title (for example "All measurements" on the Health tab). From 860 px
 * some disclosures are panels that are always open (Details, Vet visits, Feeding), and the others
 * start open: then there is nothing to click.
 */
export async function openDisclosure(page: Page, title: string) {
  // `:not(.tabpane.neighbour *)` skips the hidden copy of a neighbouring tab (Rule NB-E2E).
  const summary = page.locator('summary:not(.tabpane.neighbour *)').filter({ hasText: title });
  const panel = page
    .locator('.card:not(.tabpane.neighbour *)')
    .filter({ has: page.getByRole('heading', { level: 2, name: title, exact: true }) });
  await summary.or(panel).first().waitFor();
  // From 860 px a disclosure starts open: only a closed one needs the click.
  if (
    (await summary.count()) > 0 &&
    !(await summary.first().evaluate((el) => el.parentElement?.hasAttribute('open')))
  )
    await summary.click();
}

/** Opens the "Details" disclosure on a pet's Overview tab. */
export async function openDetails(page: Page) {
  await openDisclosure(page, 'Details');
}

/** A finder with no account opens the public page at `path` and sends a message. */
export async function sendFinderMessage(
  browser: Browser,
  path: string,
  message: string,
  options: { location?: boolean } = {},
) {
  const context = await browser.newContext({
    baseURL: appBaseURL(),
    ...(options.location
      ? {
          geolocation: { latitude: 27.7, longitude: 85.3, accuracy: 25 },
          permissions: ['geolocation' as const],
        }
      : {}),
  });
  try {
    const finder = await context.newPage();
    await finder.goto(path);
    if (options.location) {
      await finder.getByRole('button', { name: 'Share my location' }).click();
      await expect(finder.locator('.located')).toBeVisible();
    }
    await finder.getByLabel('Message (anyone with this tag can read it)').fill(message);
    await finder.getByRole('button', { name: 'Send to the owner' }).click();
    await expect(finder.getByText('Sent. Thank you for helping.')).toBeVisible();
  } finally {
    await context.close();
  }
}

/**
 * Makes an account with a pet whose emergency card is shared, and returns the public path a
 * finder would open. With `lost` the pet is marked as lost with a message. With `board` the owner
 * posts a note and a finder sends a message, so the public page has a household and a finder entry.
 */
export async function shareEmergencyCard(
  browser: Browser,
  options: { lost?: boolean; board?: boolean } = {},
): Promise<string> {
  const context = await browser.newContext({ baseURL: appBaseURL() });
  try {
    const page = await context.newPage();
    await signUp(page, 'public-card');
    await addPet(page, 'Momo');
    await page.getByRole('link', { name: 'Emergency card' }).click();
    await page.getByRole('button', { name: 'Set up card' }).click();
    await page.getByLabel('My name', { exact: true }).check();
    await page.getByLabel('Name to show').fill('Sam Owner');
    await page.getByLabel('My phone number', { exact: true }).check();
    await page.getByLabel('Phone number to show').fill('+1 555 0100');
    await page.getByLabel('Notes', { exact: true }).check();
    await page.getByLabel('Notes for a finder').fill('Shy, will hide');
    await page.getByRole('button', { name: 'Save card' }).click();
    await expect(page.locator('.toast').filter({ hasText: 'Saved.' })).toBeVisible();
    await waitSynced(page);
    await page.getByRole('button', { name: 'Create link' }).click();
    const link = (await page.getByTestId('emergency-link').textContent()) ?? '';
    if (options.board) {
      await page.getByLabel('Leave a message for finders').fill('Call us any time');
      await page.getByRole('button', { name: 'Post', exact: true }).click();
      await expect(
        page.locator('.toast').filter({ hasText: 'Posted on the tag page' }),
      ).toBeVisible();
      await sendFinderMessage(browser, new URL(link).pathname, 'Found near the park');
    }
    if (options.lost) {
      await page.getByRole('button', { name: 'Mark Momo as lost' }).click();
      await page.getByLabel('Message for a finder').fill('Please call me');
      await page.getByRole('button', { name: 'Mark as lost', exact: true }).click();
      await expect(page.getByRole('button', { name: 'Turn off lost mode' })).toBeVisible();
      await waitSynced(page);
    }
    return new URL(link).pathname;
  } finally {
    await context.close();
  }
}

/** On /household as the owner: opens the Invite sheet, picks the role and creates the invite. */
export async function createInvite(page: Page, role: 'Viewer' | 'Caretaker' = 'Caretaker') {
  await page.getByRole('button', { name: 'Invite', exact: true }).click();
  await page.getByRole('group', { name: 'Invite as' }).getByRole('button', { name: role }).click();
  await page.getByRole('button', { name: 'Create invite' }).click();
}

/** The e2e API: E2E_API_PORT when set (a worktree slot), else by the app's port: 4173 -> 3100 (CI), 4273 -> 3200 (local config). */
export const api = (page: Page) =>
  process.env.E2E_API_PORT
    ? `http://127.0.0.1:${process.env.E2E_API_PORT}`
    : new URL(page.url()).port === '4273'
      ? 'http://127.0.0.1:3200'
      : 'http://127.0.0.1:3100';
