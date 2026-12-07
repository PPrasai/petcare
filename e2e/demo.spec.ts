import { expect, test } from './support/test';
import type { Page } from './support/test';
import { createInvite, openDisclosure } from './support/app';
import { segment } from './support/controls';

const SKIP_STORES = new Set(['outbox', 'meta', 'problems', 'conflicts', 'pendingFiles']);

/** Every record in the demo database, without timestamps (they change each time it is seeded). */
async function snapshot(page: Page): Promise<unknown[]> {
  return page.evaluate(
    (skip) =>
      new Promise<unknown[]>((resolve, reject) => {
        const open = indexedDB.open('petcare-u-demo-user');
        open.onerror = () => reject(open.error);
        open.onsuccess = async () => {
          const db = open.result;
          const rows: unknown[] = [];
          for (const name of Array.from(db.objectStoreNames)) {
            if (skip.includes(name)) continue;
            const all = await new Promise<
              {
                id: string;
                type: string;
                version: number;
                deletedAt: string | null;
                data: unknown;
              }[]
            >((done) => {
              const request = db.transaction(name).objectStore(name).getAll();
              request.onsuccess = () => done(request.result);
            });
            for (const r of all) {
              rows.push({
                id: r.id,
                type: r.type,
                version: r.version,
                deletedAt: r.deletedAt,
                data: r.data,
              });
            }
          }
          db.close();
          resolve(
            rows.sort((a, b) =>
              String((a as { id: string }).id).localeCompare(String((b as { id: string }).id)),
            ),
          );
        };
      }),
    [...SKIP_STORES],
  );
}

// CAP-03 / QA-03: the demo is complete, marked, resettable, and never touches the server.
test('the demo works end to end with no request to /api, and reset restores the sample data', async ({
  page,
}) => {
  await page.goto('/sign-in');
  const tryDemo = page.getByRole('button', { name: 'Try the demo' });
  await expect(tryDemo).toBeVisible();

  const apiCalls: string[] = [];
  page.on('request', (request) => {
    if (new URL(request.url()).pathname.startsWith('/api/')) apiCalls.push(request.url());
  });

  await tryDemo.click();
  const banner = page.getByRole('region', { name: 'Demo mode' });
  await expect(banner).toContainText('Demo — changes stay on this device');

  // Home ranks the sample pets by what needs doing.
  await expect(
    page.getByRole('heading', { level: 1, name: /^Good (morning|afternoon|evening)/ }),
  ).toBeVisible();
  const row = (name: string) => page.getByTestId('pet-row').filter({ hasText: name });
  await expect(row('Momo')).toBeVisible();
  await expect(row('Biralo')).toBeVisible();

  // The profile, with every section of a pet.
  await row('Momo').click();
  for (const [tab, text] of [
    ['Health', 'Rabies'],
    ['Health', 'Carprofen'],
    ['Health', 'Annual check-up'],
    ['Health', 'Chicken'],
    ['Care', 'Morning walk'],
    ['Files', 'Rabies certificate'],
  ] as const) {
    await page.getByRole('tab', { name: tab, exact: true }).click();
    // Vet visits sit in a disclosure that starts closed (a panel from 860 px).
    if (text === 'Annual check-up') await openDisclosure(page, 'Vet visits');
    await expect(page.getByText(text).first()).toBeVisible();
  }

  // A sample file opens from the device, and the server-only link is explained, not offered.
  await page.getByRole('button', { name: 'View Rabies certificate' }).click();
  await expect(page.getByRole('dialog').locator('img')).toBeVisible();
  await page.keyboard.press('Escape');
  await page.getByRole('link', { name: 'Emergency card' }).click();
  await expect(page.getByText(/public emergency link needs an account/)).toBeVisible();
  await expect(page.getByRole('button', { name: 'Create link' })).toHaveCount(0);

  // Expenses, contacts, household, settings and sync activity.
  await page.getByRole('link', { name: 'Expenses', exact: true }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Expenses' })).toBeVisible();
  await page.getByRole('link', { name: 'Household', exact: true }).click();
  await expect(page.getByText(/People and invites in the demo stay on this device/)).toBeVisible();
  await expect(page.getByTestId('member-row').filter({ hasText: 'Sam' })).toContainText(
    'Caretaker',
  );
  await page.getByRole('link', { name: 'Settings', exact: true }).click();
  await expect(page.getByText(/Phone notifications need an account/)).toBeVisible();
  await page.getByRole('link', { name: 'Contacts' }).first().click();
  await expect(page.getByText('Dr. Rai')).toBeVisible();
  await page.getByRole('link', { name: 'Settings', exact: true }).click();
  await page.getByRole('link', { name: 'Sync activity' }).click();
  // The demo keeps its data on the device: no contradiction, and nothing to sync.
  await expect(page.getByText('Demo data is kept on this device')).toBeVisible();
  await expect(page.getByText('Kept on this device', { exact: true })).toBeVisible();
  await expect(page.getByText('All changes saved')).toHaveCount(0);
  await expect(page.getByText('Not synced yet')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Sync now' })).toHaveCount(0);

  // Changes stay on the device, survive a reload, and are gone after a reset.
  const fresh = await snapshot(page);
  await page.getByRole('link', { name: 'Home', exact: true }).first().click();
  await page.getByRole('link', { name: 'Add a pet' }).first().click();
  await page.getByLabel('Name', { exact: true }).fill('Pixel');
  await page.getByRole('button', { name: 'Save pet' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Pixel' })).toBeVisible();
  expect(await snapshot(page)).not.toEqual(fresh);

  await page.reload();
  await expect(banner).toBeVisible();
  await page.getByRole('link', { name: 'Home', exact: true }).first().click();
  await expect(row('Pixel')).toBeVisible();

  await page.getByRole('button', { name: 'Reset demo' }).click();
  await expect(row('Pixel')).toHaveCount(0);
  await expect(row('Momo')).toBeVisible();
  expect(await snapshot(page)).toEqual(fresh);

  // The whole session, reload included, sent nothing to the server.
  expect(apiCalls).toEqual([]);

  // Leaving returns to sign-in. Only then does the page ask for the sign-in options again, because
  // the demo was reopened by a reload and so never loaded them.
  await page.getByRole('button', { name: 'Exit demo' }).click();
  await expect(page.getByRole('button', { name: 'Try the demo' })).toBeVisible();
  await expect(banner).toHaveCount(0);

  expect(apiCalls.every((url) => new URL(url).pathname === '/api/config')).toBe(true);
});

// The household in the demo works from the device: people, roles, invites and the name are kept in
// IndexedDB, nothing goes to the server, and what an account is needed for is not offered.
test('demo household: roles, invites, removal and rename work on the device and survive a reload', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.route('**/api/**', (route) => route.abort('connectionrefused'));
  await page.goto('/sign-in');
  await page.getByRole('button', { name: 'Try the demo' }).click();
  await expect(page.getByRole('region', { name: 'Demo mode' })).toBeVisible();
  const problems: string[] = [];
  const apiCalls: string[] = [];
  page.on('console', (m) => {
    if (m.type() === 'error') problems.push(m.text());
  });
  page.on('pageerror', (e) => problems.push(String(e)));
  page.on('request', (r) => {
    if (new URL(r.url()).pathname.startsWith('/api/')) apiCalls.push(r.url());
  });

  await page.getByRole('link', { name: 'Household', exact: true }).first().click();
  const member = (name: string) => page.getByTestId('member-row').filter({ hasText: name });
  await expect(member('Alex')).toContainText('Owner');
  await expect(member('Sam')).toContainText('Caretaker');
  await expect(member('Riya')).toContainText('Viewer');
  await expect(page.getByText(/nobody can really join/)).toBeVisible();

  // What needs an account is not offered.
  await expect(page.getByRole('button', { name: 'Leave household' })).toHaveCount(0);
  await expect(page.getByRole('link', { name: 'Join with a link or code' })).toHaveCount(0);

  // A role change.
  await page.getByRole('button', { name: 'Manage Sam' }).click();
  const manage = page.getByRole('dialog', { name: 'Sam' });
  await expect(manage.getByRole('button', { name: /^Make Sam the owner/ })).toHaveCount(0);
  await segment(page, 'Role of Sam', 'Viewer');
  await page.keyboard.press('Escape');
  await expect(member('Sam')).toContainText('Viewer');

  // An invite is made, listed, and revoked; its link says it is only a demo.
  await createInvite(page, 'Viewer');
  const created = page.getByRole('region', { name: 'New invite' });
  await expect(created).toContainText('Demo invite');
  await expect(created.getByTestId('invite-code')).toContainText('DEMO-');
  await expect(page.getByRole('heading', { level: 2, name: 'Open invites' })).toBeVisible();
  await page.getByRole('button', { name: /^Revoke / }).click();
  await expect(page.getByText('No open invites')).toBeVisible();

  // A removal and a rename.
  await page.getByRole('button', { name: 'Manage Riya' }).click();
  await page
    .getByRole('dialog', { name: 'Riya' })
    .getByRole('button', { name: /^Remove Riya/ })
    .click();
  await expect(member('Riya')).toHaveCount(0);
  await page.getByRole('button', { name: 'Rename household' }).click();
  await page.getByLabel('New name').fill('Our home');
  await page
    .getByRole('dialog', { name: 'Rename household' })
    .getByRole('button', { name: 'Save' })
    .click();
  await expect(page.getByText(/Our home/).first()).toBeVisible();

  // All of it is still there after a reload, and nothing went to the server.
  await page.reload();
  await page.getByRole('link', { name: 'Household', exact: true }).first().click();
  await expect(member('Sam')).toContainText('Viewer');
  await expect(member('Riya')).toHaveCount(0);
  await expect(page.getByText(/Our home/).first()).toBeVisible();
  expect({ problems, apiCalls }).toEqual({ problems: [], apiCalls: [] });

  // A direct visit to the join page explains itself instead of failing.
  await page.goto('/join');
  await expect(page.getByText('Joining a household needs an account')).toBeVisible();
});

test('demo household on a phone keeps its fixed list of people and explains why', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.route('**/api/**', (route) => route.abort('connectionrefused'));
  await page.goto('/sign-in');
  await page.getByRole('button', { name: 'Try the demo' }).click();
  await page.goto('/household');
  await expect(page.getByTestId('member-row')).toHaveCount(3);
  await expect(page.getByText(/works in the demo from a wider screen/)).toBeVisible();
  await expect(page.getByRole('button', { name: 'Invite', exact: true })).toHaveCount(0);
});
