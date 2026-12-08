import { readFileSync } from 'node:fs';
import AxeBuilder from '@axe-core/playwright';
import { expect, test } from './support/test';
import type { Browser, Page } from './support/test';
import { addPet, api, signUp, waitSynced } from './support/app';

// QA-47 and QA-48 (DIS-petcare-010 E2): a finder's scan and reply reach the owner, and the
// public page's notice and form are accessible. Geolocation is read only on the button press.

const ANDROID =
  'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Mobile Safari/537.36';

/** Counts calls to getCurrentPosition; with `deny`, every call fails as a refused permission. */
function countGeolocation(deny: boolean) {
  const w = window as unknown as { geoCalls: number };
  w.geoCalls = 0;
  const geo = navigator.geolocation;
  const real = geo.getCurrentPosition.bind(geo);
  geo.getCurrentPosition = (ok, fail, options) => {
    w.geoCalls += 1;
    if (deny) fail?.({ code: 1, message: 'denied' } as GeolocationPositionError);
    else real(ok, fail, options);
  };
}

const geoCalls = (page: Page) =>
  page.evaluate(() => (window as unknown as { geoCalls: number }).geoCalls);

/** Signs up an owner with Momo's card (phone shown) and a link; returns the public path. */
async function ownerWithLink(page: Page, label: string, options: { lost?: boolean } = {}) {
  await signUp(page, label);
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
  if (options.lost) {
    await page.getByRole('button', { name: 'Mark Momo as lost' }).click();
    await page.getByLabel('Message for a finder').fill('Please call me');
    await page.getByRole('button', { name: 'Mark as lost', exact: true }).click();
    await expect(page.getByRole('button', { name: 'Turn off lost mode' })).toBeVisible();
    await waitSynced(page);
  }
  return new URL(link).pathname;
}

async function finderContext(browser: Browser, deny = false) {
  const context = await browser.newContext({
    baseURL: test.info().project.use.baseURL,
    userAgent: ANDROID,
    ...(deny
      ? {}
      : {
          geolocation: { latitude: 27.712345, longitude: 85.312345, accuracy: 18 },
          permissions: ['geolocation'],
        }),
  });
  await context.addInitScript(countGeolocation, deny);
  // The finder's light and dark cells follow the device: pinned to Match my device, not to the clock (SPEC-petcare-003 §5.11.1).
  await context.addInitScript(() => {
    try {
      localStorage.setItem('petcare-theme', 'system');
    } catch {
      // No storage: the default applies.
    }
  });
  return context;
}

test('a scan and a reply reach the owner, with one push each (QA-47)', async ({
  page,
  browser,
}) => {
  const path = await ownerWithLink(page, 'emfinder');

  // The owner has push on and one device.
  const origin = new URL(page.url()).origin;
  const endpoint = `https://push.example.test/qa47-${Date.now()}`;
  const me = (await (await page.request.get('/api/me')).json()) as {
    preferences: Record<string, unknown>;
  };
  const prefs = await page.request.put('/api/me/preferences', {
    headers: { origin },
    data: { ...me.preferences, pushEnabled: true },
  });
  expect(prefs.status()).toBe(200);
  const sub = await page.request.post('/api/push/subscriptions', {
    headers: { origin },
    data: { endpoint, keys: { p256dh: 'p256dh-key', auth: 'auth-key' } },
  });
  expect(sub.status()).toBe(201);

  const context = await finderContext(browser);
  try {
    const finder = await context.newPage();
    await finder.goto(path);
    await expect(finder.getByRole('heading', { level: 1, name: 'Momo' })).toBeVisible();
    await finder.reload(); // within 10 minutes, from the same address: not a second scan
    await expect(finder.getByRole('heading', { name: 'Help Momo get home' })).toBeVisible();
    expect(await geoCalls(finder)).toBe(0);

    await finder.getByRole('button', { name: 'Share my location' }).click();
    await expect(finder.getByText(/^Location added \(about 18 m\)$/)).toBeVisible();
    expect(await geoCalls(finder)).toBe(1);
    await finder
      .getByLabel('Message (anyone with this tag can read it)')
      .fill('Found her by the park gate.');
    await finder.getByRole('button', { name: 'Send to the owner' }).click();
    await expect(finder.getByRole('status').filter({ hasText: 'Sent.' })).toHaveText(
      'Sent. Thank you for helping.',
    );
  } finally {
    await context.close();
  }

  await page.goto('/emergency');
  const activity = page.locator('[data-area="activity"]');
  await expect(activity.getByRole('heading', { name: 'Scans and messages' })).toBeVisible();
  await expect(activity.getByText('Opened once since this link was made')).toBeVisible();
  const list = page.getByTestId('emergency-activity');
  await expect(list.getByText('Tag opened · Android phone')).toHaveCount(1);
  await expect(list.getByText('Found her by the park gate.')).toBeVisible();
  await expect(list.getByRole('link', { name: 'Open the location on a map' })).toHaveAttribute(
    'href',
    'https://www.openstreetmap.org/?mlat=27.7123&mlon=85.3123#map=17/27.7123/85.3123',
  );

  const pushes = async () =>
    (
      (await (await page.request.get(`${api(page)}/__test/pushes`)).json()) as {
        endpoint: string;
        payload: { title: string; tag: string };
      }[]
    ).filter((p) => p.endpoint === endpoint);
  await expect.poll(async () => (await pushes()).length).toBe(2);
  const titles = (await pushes()).map((p) => p.payload.title).sort();
  expect(titles).toEqual(["Momo's finder sent a message", "Someone opened Momo's tag"]);
});

test('the notice comes first, the form is accessible, and empty or refused input is handled (QA-48)', async ({
  page,
  browser,
}) => {
  test.slow();
  const normal = await ownerWithLink(page, 'emform');
  const ownerLost = await browser.newContext({ baseURL: test.info().project.use.baseURL });
  let lost: string;
  try {
    lost = await ownerWithLink(await ownerLost.newPage(), 'emformlost', { lost: true });
  } finally {
    await ownerLost.close();
  }

  const context = await finderContext(browser, true);
  try {
    const finder = await context.newPage();
    for (const [label, path] of [
      ['normal', normal],
      ['lost', lost],
    ] as const) {
      for (const size of [
        { width: 390, height: 844 },
        { width: 1280, height: 720 },
      ]) {
        for (const colorScheme of ['light', 'dark'] as const) {
          const cell = `${label}@${size.width}/${colorScheme}`;
          await finder.setViewportSize(size);
          await finder.emulateMedia({ colorScheme });
          await finder.goto(path);
          const help = finder.locator('[data-area="help"]');
          const notice = help.getByText(
            'The owner sees the time you opened this page and your device type. Your message is shown on this page to anyone with this tag. Your location and phone or email go only to the owner.',
          );
          await expect(notice, cell).toBeVisible();
          // The notice is above the form, in reading order and on screen.
          const [n, f] = await Promise.all([
            notice.boundingBox(),
            help.locator('form').boundingBox(),
          ]);
          expect(n && f && n.y + n.height <= f.y, cell).toBe(true);

          const results = await new AxeBuilder({ page: finder })
            .include('.public')
            .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
            .analyze();
          const blocking = results.violations
            .filter((v) => v.impact === 'serious' || v.impact === 'critical')
            .map((v) => `${v.id}: ${v.nodes.map((x) => x.target.join(' ')).join(' | ')}`);
          expect(blocking, cell).toEqual([]);
        }
      }
    }

    // Nothing filled: refused in the page, no request sent.
    const replies: string[] = [];
    finder.on('request', (r) => {
      if (r.url().endsWith('/reply')) replies.push(r.url());
    });
    await finder.getByRole('button', { name: 'Send to the owner' }).click();
    const help = finder.locator('[data-area="help"]');
    await expect(help.getByRole('alert')).toHaveText('Add a message, a contact or your location.');
    expect(replies).toEqual([]);

    // A refused location keeps the form usable.
    await finder.getByRole('button', { name: 'Share my location' }).click();
    await expect(finder.getByText('Location not shared.')).toBeVisible();
    expect(await geoCalls(finder)).toBe(1);
    await finder.getByLabel('Your phone or email (optional)').fill('+1 555 0199');
    await finder.getByRole('button', { name: 'Send to the owner' }).click();
    await expect(finder.getByText('Sent. Thank you for helping.')).toBeVisible();
    expect(replies).toHaveLength(1);
  } finally {
    await context.close();
  }
});

/** A Permissions-Policy value that would stop the page's own origin from asking for a location. */
const blocksGeolocation = (policy: string) => {
  const rule = /geolocation\s*=\s*(\([^)]*\)|\S+)/i.exec(policy)?.[1] ?? null;
  return rule !== null && !/\bself\b|\*/.test(rule);
};

test('no Permissions-Policy blocks geolocation on the public page (QA-48)', async ({ page }) => {
  expect(blocksGeolocation('geolocation=()')).toBe(true);
  expect(blocksGeolocation('camera=(), geolocation=(self)')).toBe(false);

  const res = await page.request.get(`/e/${'A'.repeat(43)}`);
  expect(res.status()).toBe(200);
  const served = res.headers()['permissions-policy'] ?? '';
  expect(blocksGeolocation(served), served).toBe(false);

  // Production headers come from Caddy; none of its lines may block it either.
  const caddy = readFileSync('deploy/Caddyfile', 'utf8');
  for (const line of caddy.split('\n').filter((l) => /permissions-policy/i.test(l))) {
    expect(blocksGeolocation(line), line).toBe(false);
  }
});
