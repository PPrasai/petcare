import { expect, test } from './support/test';
import type { Page } from './support/test';
import { addPet, createInvite, signUp, waitSynced } from './support/app';

// QA-46 (DIS-petcare-010 E1): the emergency link is stored, so its QR is there again after a
// reload and for the other members of the household. Regenerating and revoking ask first.

/** The API the page talks to, by port: 4173 → 3100 (CI), 4273 → 3200 (local config). */
const noKeyApi = (page: Page) =>
  process.env.E2E_API_PORT
    ? `http://127.0.0.1:${Number(process.env.E2E_API_PORT) + 1}`
    : new URL(page.url()).port === '4273'
      ? 'http://127.0.0.1:3201'
      : 'http://127.0.0.1:3101';

const qr = (page: Page) => page.getByRole('img', { name: 'QR code of the emergency link' });

async function cardWithPhone(page: Page) {
  await page.getByRole('link', { name: 'Emergency card' }).click();
  await page.getByRole('button', { name: 'Set up card' }).click();
  await page.getByLabel('My phone number', { exact: true }).check();
  await page.getByLabel('Phone number to show').fill('+1 555 0100');
  await page.getByRole('button', { name: 'Save card' }).click();
  await expect(page.locator('.toast').filter({ hasText: 'Saved.' })).toBeVisible();
  await waitSynced(page);
}

test('the link survives a reload, other members see it, and regenerating asks first', async ({
  page,
  browser,
}) => {
  await signUp(page, 'emlink');
  await addPet(page, 'Momo');
  await cardWithPhone(page);

  await page.getByRole('button', { name: 'Create link' }).click();
  const link = page.getByTestId('emergency-link');
  await expect(link).toHaveText(/\/e\/[A-Za-z0-9_-]{43}$/);
  const first = (await link.textContent()) ?? '';
  await expect(page.getByText(/^Active since /)).toBeVisible();

  await page.reload();
  await expect(link).toHaveText(first);
  await expect(qr(page).locator('svg')).toBeVisible();

  // A viewer of the household sees the same link and QR, without the owner's buttons.
  await page.getByRole('link', { name: 'Household', exact: true }).click();
  await createInvite(page, 'Viewer');
  const code = (await page.getByTestId('invite-code').textContent()) ?? '';
  const other = await browser.newContext();
  try {
    const viewer = await other.newPage();
    await signUp(viewer, 'emviewer');
    await viewer.goto('/join');
    await viewer.getByLabel('Invite code').fill(code);
    await viewer.getByRole('button', { name: 'Check code' }).click();
    await viewer.getByRole('button', { name: 'Join household' }).click();
    await expect(viewer.getByRole('navigation', { name: 'Main' })).toBeVisible();
    await viewer.goto('/emergency');
    await expect(viewer.getByTestId('emergency-link')).toHaveText(first);
    await expect(qr(viewer)).toBeVisible();
    await expect(viewer.getByRole('button', { name: 'Make a new link' })).toHaveCount(0);
    await expect(viewer.getByRole('button', { name: 'Revoke link' })).toHaveCount(0);
  } finally {
    await other.close();
  }

  // Regenerate: a confirm first; Cancel changes nothing.
  await page.goto('/emergency');
  await expect(link).toHaveText(first);
  await page.getByRole('button', { name: 'Make a new link' }).click();
  const confirm = page.getByRole('dialog', { name: 'Make a new link?' });
  await expect(confirm).toContainText('Printed tags with the old code will stop working.');
  await confirm.getByRole('button', { name: 'Cancel' }).click();
  await expect(confirm).toBeHidden();
  await expect(link).toHaveText(first);

  await page.getByRole('button', { name: 'Make a new link' }).click();
  await confirm.getByRole('button', { name: 'Make a new link' }).click();
  await expect(page.locator('.toast').filter({ hasText: 'New link ready' })).toBeVisible();
  await expect(link).not.toHaveText(first);
  const second = (await link.textContent()) ?? '';
  expect(second).toMatch(/\/e\/[A-Za-z0-9_-]{43}$/);
  const token = (url: string) => new URL(url).pathname.split('/').pop() ?? '';
  expect((await page.request.get(`/api/public/emergency/${token(first)}`)).status()).toBe(404);
  expect((await page.request.get(`/api/public/emergency/${token(second)}`)).status()).toBe(200);
  await page.reload();
  await expect(link).toHaveText(second);

  // Revoke: the placeholder and "Create link" come back.
  await page.getByRole('button', { name: 'Revoke link' }).click();
  const revoke = page.getByRole('dialog', { name: 'Revoke the link?' });
  await revoke.getByRole('button', { name: 'Revoke link' }).click();
  await expect(
    page.locator('.toast').filter({ hasText: 'The link no longer works.' }),
  ).toBeVisible();
  await expect(link).toHaveCount(0);
  await expect(page.getByText('Create a link to get the code.')).toBeVisible();
  await page.reload();
  await expect(page.getByRole('button', { name: 'Create link' })).toBeVisible();
  expect((await page.request.get(`/api/public/emergency/${token(second)}`)).status()).toBe(404);
});

test.describe('the shown-once fallback', () => {
  // page.route does not see requests a service worker makes (WebKit), so none is installed.
  test.use({ serviceWorkers: 'block' });

  test('without EMERGENCY_LINK_KEY the link is shown once, then the panel says so', async ({
    page,
  }) => {
    await signUp(page, 'emnokey');
    await addPet(page, 'Momo');
    await cardWithPhone(page);

    // Every API call of this page goes to the stack's second API, which has no key.
    const target = noKeyApi(page);
    await page.route('**/api/**', async (route) => {
      const request = route.request();
      const url = new URL(request.url());
      // The headers as sent to the app's origin, plus the session cookie (WebKit leaves it out).
      const cookie = (await page.context().cookies()).map((c) => `${c.name}=${c.value}`).join('; ');
      const response = await route.fetch({
        url: `${target}${url.pathname}${url.search}`,
        headers: { ...(await request.allHeaders()), cookie },
      });
      await route.fulfill({ response });
    });

    await page.getByRole('button', { name: 'Create link' }).click();
    const link = page.getByTestId('emergency-link');
    await expect(link).toHaveText(/\/e\/[A-Za-z0-9_-]{43}$/);
    const shown = (await link.textContent()) ?? '';

    await page.reload();
    await expect(
      page.getByText(
        "This link works, but its code can't be shown again. Make a new link to see it.",
      ),
    ).toBeVisible();
    await expect(page.getByText(/^Active since /)).toBeVisible();
    await expect(link).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Make a new link' })).toBeVisible();

    // The tag still works.
    const token = new URL(shown).pathname.split('/').pop() ?? '';
    expect((await page.request.get(`/api/public/emergency/${token}`)).status()).toBe(200);
  });
});

// QA-49 (DIS-petcare-010 E3): the contact is obvious. Typing a phone ticks it; unticking it
// hides the number from If found and from the public page.
test('typing a phone ticks it, and an unticked phone is hidden everywhere', async ({ page }) => {
  await signUp(page, 'emcontact');
  await addPet(page, 'Momo');
  await page.getByRole('link', { name: 'Emergency card' }).click();
  await page.getByRole('button', { name: 'Set up card' }).click();

  const phoneBox = page.getByLabel('My phone number', { exact: true });
  const nameBox = page.getByLabel('My name', { exact: true });
  const sees = page.getByTestId('finder-sees');
  await expect(phoneBox).not.toBeChecked();
  await expect(sees).toHaveText('Finders will see: Photo, Name, and Species');
  await expect(page.getByText(`Finders can't call you.`, { exact: false })).toBeVisible();

  await page.getByLabel('Phone number to show').fill('+1 555 0100');
  await expect(phoneBox).toBeChecked();
  await expect(nameBox).toBeChecked();
  await expect(sees).toHaveText('Finders will see: Photo, Name, Species, and My phone number');
  await page.getByLabel('Name to show').fill('Sam Owner');
  await expect(sees).toHaveText(
    'Finders will see: Photo, Name, Species, My name, and My phone number',
  );

  await phoneBox.uncheck();
  await expect(sees).toHaveText('Finders will see: Photo, Name, Species, and My name');
  await page.getByRole('button', { name: 'Save card' }).click();
  await expect(page.locator('.toast').filter({ hasText: 'Saved.' })).toBeVisible();
  await waitSynced(page);

  const found = page
    .locator('[data-area="found"]')
    .or(page.locator('.card').filter({ has: page.getByRole('heading', { name: 'If found' }) }));
  await expect(found.first()).toContainText('Your phone is hidden from finders.');
  await expect(found.first()).toContainText('Sam Owner');
  await expect(found.first()).not.toContainText('+1 555 0100');
  await expect(
    page.getByText('your phone is hidden, so finders can only send a message'),
  ).toBeVisible();

  await page.getByRole('button', { name: 'Create link' }).click();
  const link = (await page.getByTestId('emergency-link').textContent()) ?? '';
  const card = await (
    await page.request.get(`/api/public/emergency/${link.split('/').pop()}`)
  ).json();
  expect(card.ownerPhone).toBeUndefined();
  await page.goto(new URL(link).pathname);
  await expect(page.getByRole('heading', { level: 1, name: 'Momo' })).toBeVisible();
  await expect(page.getByText('+1 555 0100')).toHaveCount(0);
});
