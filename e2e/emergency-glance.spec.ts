import { expect, test } from '@playwright/test';
import type { Browser, Page } from '@playwright/test';
import { addPet, createInvite, signUp, uniqueEmail, waitSynced } from './support/app';

// QA-52 (c), DIS-petcare-015 (F3): a lost pet is marked everywhere it is shown, and new tag
// activity shows as a dot and a line until a member opens S-33 (the "seen" mark is per user, on
// the server). chromium and webkit.

const NEWS = 'Tag opened · 1 new message · Location shared';
const PASSWORD = 'correct-horse-battery';
const octet = () => Math.floor(Math.random() * 250) + 1;

/** Owner: a pet with a shared card and an active link, then lost mode on. Returns the tag path. */
async function lostPetWithLink(page: Page) {
  const email = await signUp(page, 'glance');
  await addPet(page, 'Momo');
  await page.getByRole('link', { name: 'Emergency card' }).click();
  await page.getByRole('button', { name: 'Set up card' }).click();
  await page.getByLabel('My phone number', { exact: true }).check();
  await page.getByLabel('Phone number to show').fill('+1 555 0100');
  await page.getByRole('button', { name: 'Save card' }).click();
  await expect(page.locator('.toast').filter({ hasText: 'Saved.' })).toBeVisible();
  await waitSynced(page);
  await page.getByRole('button', { name: 'Create link' }).click();
  const link = (await page.getByTestId('emergency-link').textContent()) ?? '';
  await page.getByRole('button', { name: 'Mark Momo as lost' }).click();
  await page.getByLabel('Message for a finder').fill('Please call me');
  await page.getByRole('button', { name: 'Mark as lost', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Turn off lost mode' })).toBeVisible();
  await waitSynced(page);
  return { email, path: new URL(link).pathname };
}

/** A finder with no account opens the tag, shares a location and sends a message. */
async function finderActs(browser: Browser, baseURL: string, path: string) {
  const context = await browser.newContext({
    baseURL,
    geolocation: { latitude: 27.7, longitude: 85.3, accuracy: 25 },
    permissions: ['geolocation'],
  });
  try {
    const finder = await context.newPage();
    await finder.goto(path);
    await expect(finder.getByRole('heading', { level: 1, name: 'Momo' })).toBeVisible();
    await finder.getByRole('button', { name: 'Share my location' }).click();
    await expect(finder.locator('.located')).toBeVisible();
    await finder.getByLabel('Message (anyone with this tag can read it)').fill('Found her');
    await finder.getByRole('button', { name: 'Send to the owner' }).click();
    await expect(finder.getByText('Sent. Thank you for helping.')).toBeVisible();
  } finally {
    await context.close();
  }
}

const seenResponse = (page: Page) =>
  page.waitForResponse(
    (r) => /\/api\/emergency\/[^/]+\/seen$/.test(r.url()) && r.request().method() === 'PUT',
  );

const row = (page: Page) => page.getByTestId('pet-row').filter({ hasText: 'Momo' });

async function expectLost(page: Page, scope: ReturnType<Page['locator']>) {
  await expect(scope.locator('.avwrap.lost')).toBeVisible();
  await expect(scope.locator('.avwrap.lost .vh')).toHaveText('Lost');
}

test('lost shows on Home, the sidebar and the profile; news shows until S-33 is opened (QA-52 c)', async ({
  page,
  browser,
}) => {
  test.setTimeout(300_000);
  page.setDefaultTimeout(20_000);
  const baseURL = String(test.info().project.use.baseURL);
  await page.clock.install();
  const { email, path } = await lostPetWithLink(page);

  // Lost: the ring, LOST on the photo and the Lost pill, on Home at 390 and 1280.
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole('link', { name: 'Home', exact: true }).first().click();
  await expect(row(page)).toBeVisible();
  await expectLost(page, row(page));
  await expect(row(page).locator('.avtag')).toHaveText('LOST');
  await expect(
    row(page).getByRole('link', { name: 'Lost: open the emergency card' }),
  ).toBeVisible();
  await expect(page.locator('.ndot')).toHaveCount(0);

  await page.setViewportSize({ width: 1280, height: 800 });
  await expect(row(page).locator('.avtag')).toHaveText('LOST');
  const side = page.locator('aside.side');
  await expectLost(page, side);
  await expect(side.locator('.pill.lost')).toHaveText('Lost');

  // The profile header carries the ring and the Lost pill, as a link to the card.
  await row(page).locator('a.rowmain').click();
  await expect(page.getByRole('heading', { level: 1, name: 'Momo' })).toBeVisible();
  await expectLost(page, page.locator('.ph'));
  await expect(
    page.locator('.ph').getByRole('link', { name: 'Lost: open the emergency card' }),
  ).toBeVisible();
  await page.getByRole('link', { name: 'Home', exact: true }).first().click();
  await expect(row(page)).toBeVisible();

  // A finder opens the tag and sends a message with a location.
  await finderActs(browser, baseURL, path);

  // The summary is read again once a minute (a focus alone may fall inside the 30 s stale time).
  await page.clock.fastForward(61_000);
  await expect(row(page).locator('.ndot')).toBeVisible();
  await expect(row(page).locator('.news')).toHaveText(NEWS);
  await expect(row(page).locator('.avwrap .vh').last()).toHaveText('New tag activity');
  await expect(side.locator('.ndot')).toBeVisible();

  // Another member who has not opened S-33 sees the dot too (the mark is per user).
  const mateContext = await browser.newContext({ baseURL });
  const mate = await mateContext.newPage();
  mate.setDefaultTimeout(20_000);
  try {
    await page.getByRole('link', { name: 'Household', exact: true }).click();
    await createInvite(page);
    const invite = (await page.getByTestId('invite-link').textContent()) ?? '';
    await mate.context().setExtraHTTPHeaders({ 'x-forwarded-for': `198.52.${octet()}.${octet()}` });
    await mate.goto(new URL(invite).pathname + new URL(invite).hash);
    await mate.getByRole('link', { name: 'Create your account' }).click();
    await mate.getByLabel('Your name').fill('mate Person');
    await mate.getByLabel('Email').fill(uniqueEmail('mate'));
    await mate.getByLabel('Password', { exact: true }).fill(PASSWORD);
    await mate.getByLabel('Repeat password', { exact: true }).fill(PASSWORD);
    await mate.getByRole('button', { name: 'Create account' }).click();
    await mate.getByRole('button', { name: 'Check my invite' }).click();
    await mate.getByRole('button', { name: 'Join household' }).click();
    await expect(mate.getByRole('navigation', { name: 'Main' })).toBeVisible();
    await waitSynced(mate);
    await mate.getByRole('link', { name: 'Home', exact: true }).first().click();
    await expect(row(mate)).toBeVisible();
    await expect(row(mate).locator('.ndot')).toBeVisible();
    await expect(row(mate).locator('.news')).toHaveText(NEWS);

    // The owner opens S-33 from the Lost pill: the request goes out, and back on Home no dot.
    await page.getByRole('link', { name: 'Home', exact: true }).first().click();
    await expect(row(page)).toBeVisible();
    const seen = seenResponse(page);
    await row(page).getByRole('link', { name: 'Lost: open the emergency card' }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'Emergency card' })).toBeVisible();
    expect((await seen).status()).toBe(204);
    await page.getByRole('link', { name: 'Home', exact: true }).first().click();
    await expect(row(page)).toBeVisible();
    await expect(page.locator('.ndot')).toHaveCount(0);
    await expect(page.locator('.news')).toHaveCount(0);

    // The mate still has it: a reload reads the summary again.
    await mate.reload();
    await expect(row(mate).locator('.ndot')).toBeVisible();
  } finally {
    await mateContext.close();
  }

  // A second browser signed in as the same owner shows no dot (per user, on the server).
  const second = await browser.newContext({ baseURL });
  const device = await second.newPage();
  device.setDefaultTimeout(20_000);
  try {
    await device
      .context()
      .setExtraHTTPHeaders({ 'x-forwarded-for': `198.53.${octet()}.${octet()}` });
    await device.goto('/sign-in');
    await device.getByLabel('Email').fill(email);
    await device.getByLabel('Password', { exact: true }).fill(PASSWORD);
    const summary = device.waitForResponse((r) => r.url().includes('/emergency-summary'));
    await device.getByRole('button', { name: 'Sign in', exact: true }).click();
    await expect(device.getByRole('navigation', { name: 'Main' })).toBeVisible();
    await device.getByRole('link', { name: 'Home', exact: true }).first().click();
    await expect(
      row(device).getByRole('link', { name: 'Lost: open the emergency card' }),
    ).toBeVisible();
    const response = await summary;
    expect(response.status()).toBe(200);
    // The server says nothing is new for this card; only then is a missing dot a result.
    const { cards } = (await response.json()) as {
      cards: { newScans: number; newMessages: number; newLocations: number }[];
    };
    expect(cards.length).toBeGreaterThan(0);
    for (const c of cards) expect([c.newScans, c.newMessages, c.newLocations]).toEqual([0, 0, 0]);
    await expect(row(device).locator('.ndot')).toHaveCount(0);
    await expect(row(device).locator('.news')).toHaveCount(0);
  } finally {
    await second.close();
  }
});

// SPEC-petcare-003 5.9.2, P1-2.4 (UQ-23): with two pets, the Emergency tab opens the pet that has
// news, shows what is new, and marks it seen. Momo sorts first; the news is on Zuzu.
test('the Emergency tab opens the pet with news, shows it and clears the dot (P1-2.4)', async ({
  page,
  browser,
}) => {
  test.setTimeout(300_000);
  page.setDefaultTimeout(20_000);
  const baseURL = String(test.info().project.use.baseURL);
  await signUp(page, 'glance-news');
  await addPet(page, 'Momo');
  await addPet(page, 'Zuzu');

  // Zuzu's card and link, made on S-33 for Zuzu (the profile's Emergency card link carries ?pet=).
  await page.getByRole('link', { name: 'Emergency card' }).click();
  await expect(page).toHaveURL(/\/emergency\?pet=/);
  await expect(page.getByRole('heading', { level: 2, name: 'Zuzu' })).toBeVisible();
  await page.getByRole('button', { name: 'Set up card' }).click();
  await page.getByLabel('My phone number', { exact: true }).check();
  await page.getByLabel('Phone number to show').fill('+1 555 0100');
  await page.getByRole('button', { name: 'Save card' }).click();
  await expect(page.locator('.toast').filter({ hasText: 'Saved.' })).toBeVisible();
  await waitSynced(page);
  await page.getByRole('button', { name: 'Create link' }).click();
  const link = (await page.getByTestId('emergency-link').textContent()) ?? '';
  await waitSynced(page);
  // Leave S-33 so no poll or focus refetch there can mark the news seen before Home reads it.
  await page.goto('/');
  await expect(page.getByTestId('pet-row').first()).toBeVisible();

  // A finder writes to Zuzu's tag from a second context.
  const context = await browser.newContext({ baseURL });
  try {
    const finder = await context.newPage();
    await finder.goto(new URL(link).pathname);
    await expect(finder.getByRole('heading', { level: 1, name: 'Zuzu' })).toBeVisible();
    await finder.getByLabel('Message (anyone with this tag can read it)').fill('Found her');
    await finder.getByRole('button', { name: 'Send to the owner' }).click();
    await expect(finder.getByText('Sent. Thank you for helping.')).toBeVisible();
  } finally {
    await context.close();
  }

  // Home reads the summary on load: Zuzu has the dot, Momo does not.
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/');
  const zuzu = page.getByTestId('pet-row').filter({ hasText: 'Zuzu' });
  const momo = page.getByTestId('pet-row').filter({ hasText: 'Momo' });
  await expect(zuzu.locator('.ndot')).toBeVisible();
  await expect(momo).toBeVisible();
  await expect(momo.locator('.ndot')).toHaveCount(0);

  // The nav's Emergency tab (no ?pet=) opens Zuzu, not Momo.
  const seen = seenResponse(page);
  await page.getByRole('link', { name: 'Emergency', exact: true }).first().click();
  await expect(page).toHaveURL(/\/emergency$/);
  await expect(page.getByRole('heading', { level: 2, name: 'Zuzu' })).toBeVisible();
  await expect(page.getByRole('heading', { level: 2, name: 'Momo' })).toHaveCount(0);
  // The finder's page view is a scan too, so the line is "Tag opened · 1 new message".
  const hero = page.locator('.emhero p.news');
  await expect(hero).toHaveText('Tag opened · 1 new message');
  // The scan and the reply, both after the snapshot's time.
  const pills = page.locator('[data-area="activity"] .pill.new');
  await expect(pills).toHaveText(['New', 'New']);
  expect((await seen).status()).toBe(204);
  // The line and the pill stay for this visit, although the news is marked seen.
  await expect(hero).toHaveText('Tag opened · 1 new message');
  await expect(pills).toHaveCount(2);
  await expect(page).toHaveURL(/\/emergency$/);

  await page.getByRole('link', { name: 'Home', exact: true }).first().click();
  await expect(zuzu).toBeVisible();
  await expect(page.locator('.ndot')).toHaveCount(0);
});
