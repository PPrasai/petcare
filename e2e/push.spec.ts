import { expect, test } from '@playwright/test';
import { addPet, api, signUp, waitSynced } from './support/app';

// CAP-07: device notifications are opt-in from Settings; iOS needs the app installed first.
test('a device can be registered for push from Settings', async ({ page }) => {
  await page.addInitScript(() => {
    let current: object | null = null;
    const fake = {
      endpoint: 'https://push.example.test/device-1',
      toJSON: () => ({ keys: { p256dh: 'BPk', auth: 'auth-secret' } }),
      unsubscribe: async () => {
        current = null;
        return true;
      },
    };
    Object.defineProperty(Notification, 'permission', { get: () => 'default' });
    Notification.requestPermission = async () => 'granted';
    PushManager.prototype.getSubscription = async () => current as never;
    PushManager.prototype.subscribe = async () => {
      current = fake;
      return fake as never;
    };
  });
  await signUp(page, 'push');
  await page.getByRole('link', { name: 'Settings' }).click();
  const push = page.getByRole('switch', { name: 'Push reminders' });
  await expect(page.getByText('Notifications are off for this device.')).toBeVisible();
  await expect(push).toHaveAttribute('aria-checked', 'false');

  const registered = page.waitForResponse(
    (r) => r.url().endsWith('/api/push/subscriptions') && r.request().method() === 'POST',
  );
  await push.click();
  expect((await registered).status()).toBe(201);
  await expect(page.getByText('Notifications are on for this device.')).toBeVisible();
  await expect(push).toHaveAttribute('aria-checked', 'true');

  const removed = page.waitForResponse(
    (r) => r.url().endsWith('/api/push/subscriptions') && r.request().method() === 'DELETE',
  );
  await push.click();
  expect((await removed).status()).toBe(204);
  await expect(page.getByText('Notifications are off for this device.')).toBeVisible();
});

test('iPhone users are told to add the app to the Home Screen', async ({ browser }) => {
  const context = await browser.newContext({
    userAgent:
      'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148',
  });
  const page = await context.newPage();
  await signUp(page, 'pushios');
  await page.getByRole('link', { name: 'Settings' }).click();
  await expect(page.getByText(/add PetCare to your Home Screen/)).toBeVisible();
  await expect(page.getByRole('switch', { name: 'Push reminders' })).toBeDisabled();
  await context.close();
});

// QA-61 (c), SPEC-petcare-003 5.9.3 P1-3.4: a push reaches the open page and Home shows the dot at
// once. The notification tap is not tested here (Playwright cannot click a system notification);
// push-sw.test.ts carries the click logic and the owner checks the tap on the phone.
test('a push makes the dot appear on an open Home with no timer (QA-61)', async ({
  browser,
  baseURL,
}) => {
  test.setTimeout(120_000);
  const context = await browser.newContext({ baseURL, permissions: ['notifications'] });
  const page = await context.newPage();
  page.setDefaultTimeout(20_000);
  try {
    await signUp(page, 'pushlive');
    await addPet(page, 'Momo');
    await page.getByRole('link', { name: 'Emergency card' }).click();
    await page.getByRole('button', { name: 'Set up card' }).click();
    await page.getByLabel('My phone number', { exact: true }).check();
    await page.getByLabel('Phone number to show').fill('+1 555 0100');
    await page.getByRole('button', { name: 'Save card' }).click();
    await expect(page.locator('.toast').filter({ hasText: 'Saved.' })).toBeVisible();
    await waitSynced(page);
    await page.getByRole('button', { name: 'Create link' }).click();
    const path = new URL((await page.getByTestId('emergency-link').textContent()) ?? '').pathname;

    // The owner has push on and one device (the server records what it would send).
    const origin = new URL(page.url()).origin;
    const endpoint = `https://push.example.test/qa61-${Date.now()}`;
    const me = (await (await page.request.get('/api/me')).json()) as {
      preferences: Record<string, unknown>;
    };
    expect(
      (
        await page.request.put('/api/me/preferences', {
          headers: { origin },
          data: { ...me.preferences, pushEnabled: true },
        })
      ).status(),
    ).toBe(200);
    expect(
      (
        await page.request.post('/api/push/subscriptions', {
          headers: { origin },
          data: { endpoint, keys: { p256dh: 'p256dh-key', auth: 'auth-key' } },
        })
      ).status(),
    ).toBe(201);

    // The production worker controls the page, and CDP knows its registration.
    await page.goto('/');
    await page.evaluate(() => navigator.serviceWorker.ready.then(() => undefined));
    const cdp = await context.newCDPSession(page);
    let timer: ReturnType<typeof setTimeout> | undefined;
    const registration = new Promise<{ registrationId: string; scopeURL: string }>(
      (resolve, reject) => {
        cdp.on('ServiceWorker.workerRegistrationUpdated', ({ registrations }) => {
          const found = registrations.find(
            (r: { scopeURL: string; isDeleted: boolean }) =>
              !r.isDeleted && r.scopeURL.startsWith(origin),
          );
          if (found) resolve(found);
        });
        timer = setTimeout(
          () => reject(new Error('no SW registration reported by CDP within 10 s')),
          10_000,
        );
      },
    );
    await cdp.send('ServiceWorker.enable');
    const { registrationId } = await registration.finally(() => clearTimeout(timer));

    const row = page.getByTestId('pet-row').filter({ hasText: 'Momo' });
    await expect(row).toBeVisible();
    await expect(page.locator('.ndot')).toHaveCount(0);

    // A finder sends a message from another context.
    const finderContext = await browser.newContext({ baseURL });
    try {
      const finder = await finderContext.newPage();
      await finder.goto(path);
      await expect(finder.getByRole('heading', { level: 1, name: 'Momo' })).toBeVisible();
      await finder.getByLabel('Message (anyone with this tag can read it)').fill('Found her');
      await finder.getByRole('button', { name: 'Send to the owner' }).click();
      await expect(finder.getByText('Sent. Thank you for helping.')).toBeVisible();
    } finally {
      await finderContext.close();
    }
    const recorded = async () =>
      (
        (await (await page.request.get(`${api(page)}/__test/pushes`)).json()) as {
          endpoint: string;
          payload: { tag: string };
        }[]
      ).filter((p) => p.endpoint === endpoint);
    await expect.poll(async () => (await recorded()).length).toBeGreaterThanOrEqual(2);
    const reply = (await recorded()).find((p) => p.payload.tag.startsWith('emergency-reply-'));
    if (!reply) throw new Error('the server sent no reply push');

    // The news is on the server but the page has not been told: the dot must come from the push.
    await expect(row.locator('.ndot')).toHaveCount(0);

    // Deliver the server's payload as a real (trusted) push event; no clock is moved.
    await cdp.send('ServiceWorker.deliverPushMessage', {
      origin,
      registrationId,
      data: JSON.stringify(reply.payload),
    });
    await expect(row.locator('.ndot')).toBeVisible({ timeout: 5000 });
  } finally {
    await context.close();
  }
});
