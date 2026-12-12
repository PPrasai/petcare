import { expect, test } from './support/test';
import type { Page } from './support/test';
import { addPet, signUp, waitSynced } from './support/app';
import { animationsSettled, segment, segmentGroup } from './support/controls';
import { setAccountTheme } from './support/matrix';

// CAP-19 / CAP-20 / CAP-08 / CAP-02: preferences, calendar link, sign-in methods, export, delete.
test('a user changes preferences, links a calendar, exports data and deletes the account', async ({
  page,
}) => {
  const email = await signUp(page, 'settings');
  await addPet(page, 'Momo');
  await waitSynced(page);
  await page.getByRole('link', { name: 'Settings' }).first().click();

  // Preferences are saved to the server and applied at once (theme) and after a reload.
  await segment(page, 'Weight unit', 'Pounds (lb)');
  await segment(page, 'Theme', 'Choose');
  await segment(page, 'Look', 'Dark');
  await page.getByRole('button', { name: 'Save preferences' }).click();
  await expect(page.getByText('Preferences saved.')).toBeVisible();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await page.reload();
  await expect(
    segmentGroup(page, 'Weight unit').getByRole('button', { name: 'Pounds (lb)' }),
  ).toHaveAttribute('aria-pressed', 'true');
  const me = await (await page.request.get('/api/me')).json();
  expect(me.preferences.weightUnit).toBe('lb');

  // A bad currency is caught before anything is sent.
  await page.getByLabel('Currency (3 letters)').fill('US');
  await page.getByRole('button', { name: 'Save preferences' }).click();
  await expect(page.getByText('Check the time zone, currency and lead times.')).toBeVisible();

  // The calendar address is shown once, in a sheet, after the switch is turned on.
  const calendar = page.getByRole('switch', { name: 'Calendar feed' });
  await expect(calendar).toHaveAttribute('aria-checked', 'false');
  await calendar.click();
  await expect(page.getByLabel('Calendar address')).toHaveValue(/\/cal\/.+\.ics$/);
  await page.getByRole('button', { name: 'Done' }).click();
  await expect(calendar).toHaveAttribute('aria-checked', 'true');
  await expect(page.getByRole('button', { name: 'Replace calendar link' })).toBeVisible();
  // Turning it off asks first.
  await calendar.click();
  await page.getByRole('button', { name: 'Turn off calendar link' }).click();
  await expect(calendar).toHaveAttribute('aria-checked', 'false');

  // Change the password in its sheet: the new one works, the old one does not.
  await page.getByRole('button', { name: 'Change password' }).click();
  await page.getByLabel('Current password', { exact: true }).fill('correct-horse-battery');
  await page.getByLabel('New password', { exact: true }).fill('another-long-password');
  // A repeat that does not match is refused before anything is sent.
  await page.getByLabel('Repeat new password', { exact: true }).fill('another-long-passwurd');
  await page.getByRole('button', { name: 'Save password' }).click();
  await expect(page.getByText('The passwords do not match.')).toBeVisible();
  await page.getByLabel('Repeat new password', { exact: true }).fill('another-long-password');
  await page.getByRole('button', { name: 'Save password' }).click();
  await expect(page.getByText('Password saved.')).toBeVisible();

  // Export downloads a ZIP.
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Export', exact: true }).click();
  expect((await download).suggestedFilename()).toBe('petcare-export.zip');

  // Delete asks in a dialog, needs the typed phrase, then signs out and the account is gone.
  await page.getByRole('button', { name: 'Delete account', exact: true }).click();
  const remove = page.getByRole('button', { name: 'Delete my account' });
  await expect(remove).toBeDisabled();
  await page.getByLabel('Type DELETE MY ACCOUNT to confirm').fill('DELETE MY ACCOUNT');
  await remove.click();
  await expect(page).toHaveURL(/\/sign-in$/);
  const again = await page.request.post('/api/auth/sign-in/email', {
    data: { email, password: 'another-long-password' },
    headers: { origin: new URL(page.url()).origin },
  });
  expect(again.status()).toBe(401);
});

// AC-039 (RACC-10, amended PF-2): Match my device follows the device until a look is chosen, and the choice holds.
// The default is Time of day, so the test pins the mode `system` first (SPEC-petcare-003 §5.11 rule 3).
test('Match my device follows the device until a look is chosen in Settings, and the choice holds after a reload', async ({
  page,
}) => {
  const background = () => page.evaluate(() => getComputedStyle(document.body).backgroundColor);
  // The look's --bg (SPEC-petcare-004 5.3.1). A change of look fades (SPEC-petcare-003 5.11.3), so a sample taken
  // while the attribute has changed but the colour has not finished is a mid-fade colour (DEF-055): each sample
  // waits first for the settled value itself, then reads it.
  const light = 'rgb(242, 241, 239)';
  const dark = 'rgb(20, 22, 28)';
  const settledOn = async (colour: string) => {
    await expect(page.locator('body')).toHaveCSS('background-color', colour);
    return background();
  };
  await page.emulateMedia({ colorScheme: 'light' });
  await signUp(page, 'theme');
  await setAccountTheme(page, 'system', 'light');
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  const lightBackground = await settledOn(light);

  await page.emulateMedia({ colorScheme: 'dark' });
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  const darkBackground = await settledOn(dark);
  expect(darkBackground).not.toBe(lightBackground);

  await page.emulateMedia({ colorScheme: 'light' });
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  await settledOn(light);

  // A manual choice: Dark, with the device on light.
  await page.getByRole('link', { name: 'Settings' }).first().click();
  await segment(page, 'Theme', 'Choose');
  await segment(page, 'Look', 'Dark');
  await page.getByRole('button', { name: 'Save preferences' }).click();
  await expect(page.getByText('Preferences saved.')).toBeVisible();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await settledOn(darkBackground);

  await page.reload();
  await expect(segmentGroup(page, 'Theme').getByRole('button', { name: 'Choose' })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await expect(segmentGroup(page, 'Look').getByRole('button', { name: 'Dark' })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await settledOn(darkBackground);
});

// T3 (SPEC-petcare-003 5.11.4): the Appearance block. The clock is fixed on the context (as T1-7 does), at a local
// hour, so "Time of day" gives a look the test names. The groups are found by role and name, the buttons by their
// visible words (UQ-09).
const atHour = (hour: number) => new Date(2026, 11, 8, hour, 0, 0);
const pressed = (page: Page, group: string, option: string) =>
  segmentGroup(page, group).getByRole('button', { name: option, exact: true });
const serverPreferences = async (page: Page) =>
  (await (await page.request.get('/api/me')).json()).preferences;

// AC-181
test('T3-2: Choose then Dusk applies at once without Save, survives a reload and reaches the server, and a Theme tap never sends a form edit', async ({
  page,
}) => {
  await page.context().clock.setFixedTime(atHour(10));
  await signUp(page, 'appearance');
  await setAccountTheme(page, 'time', 'light');

  // Choose saves the look now showing: the colour stays, and the Look row shows with that look pressed.
  await segment(page, 'Theme', 'Choose');
  await expect(pressed(page, 'Look', 'Light')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');

  // Dusk applies at once, with no Save, and reaches the server.
  await segment(page, 'Look', 'Dusk');
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dusk');
  await expect.poll(async () => (await serverPreferences(page)).theme).toBe('dusk');
  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dusk');
  await expect(pressed(page, 'Theme', 'Choose')).toHaveAttribute('aria-pressed', 'true');
  await expect(pressed(page, 'Look', 'Dusk')).toHaveAttribute('aria-pressed', 'true');
  expect((await serverPreferences(page)).theme).toBe('dusk');

  // Save preferences keeps dusk.
  await page.getByRole('button', { name: 'Save preferences' }).click();
  await expect(page.getByText('Preferences saved.')).toBeVisible();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dusk');
  expect((await serverPreferences(page)).theme).toBe('dusk');

  // A Theme tap with an unsaved weight change sends the saved weight unit, not the edit.
  await segment(page, 'Weight unit', 'Pounds (lb)');
  const request = page.waitForRequest(
    (r) => r.method() === 'PUT' && new URL(r.url()).pathname === '/api/me/preferences',
  );
  await segment(page, 'Look', 'Dark');
  const sent = (await request).postDataJSON();
  expect(sent).toMatchObject({ theme: 'dark', weightUnit: 'kg' });
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await expect.poll(async () => (await serverPreferences(page)).theme).toBe('dark');
  expect((await serverPreferences(page)).weightUnit).toBe('kg');

  // The same for a tap in the Theme group, with the weight change still unsaved on the form.
  const themeRequest = page.waitForRequest(
    (r) => r.method() === 'PUT' && new URL(r.url()).pathname === '/api/me/preferences',
  );
  await segment(page, 'Theme', 'Match my device');
  const themeSent = (await themeRequest).postDataJSON();
  expect(themeSent).toMatchObject({ theme: 'system', weightUnit: 'kg' });
  await expect.poll(async () => (await serverPreferences(page)).theme).toBe('system');
  expect((await serverPreferences(page)).weightUnit).toBe('kg');

  // The form's own Save then sends the edit, with the theme the account holds now.
  await page.getByRole('button', { name: 'Save preferences' }).click();
  await expect(page.getByText('Preferences saved.')).toBeVisible();
  const saved = await serverPreferences(page);
  expect([saved.weightUnit, saved.theme]).toEqual(['lb', 'system']);
});

// AC-182
test('T3-3: the Theme and Look groups are named by their labels and Theme is described by the hint', async ({
  page,
}) => {
  // 18:00 with Time of day: dusk now, dark from 20:00.
  await page.context().clock.setFixedTime(atHour(18));
  await page.emulateMedia({ colorScheme: 'light' });
  await signUp(page, 'appearance-names');
  await setAccountTheme(page, 'time', 'dusk');

  const theme = page.getByRole('group', { name: 'Theme', exact: true });
  await expect(theme).toBeVisible();
  for (const name of ['Time of day', 'Match my device', 'Choose'])
    await expect(theme.getByRole('button', { name, exact: true })).toBeVisible();
  await expect(theme.getByRole('button')).toHaveCount(3);
  await expect(pressed(page, 'Theme', 'Time of day')).toHaveAttribute('aria-pressed', 'true');
  await expect(theme).toHaveAccessibleDescription('Now Dusk. Dark from 20:00.');
  // The look row is there only while the mode is a look.
  await expect(page.getByRole('group', { name: 'Look', exact: true })).toHaveCount(0);

  await segment(page, 'Theme', 'Choose');
  const look = page.getByRole('group', { name: 'Look', exact: true });
  await expect(look).toBeVisible();
  for (const name of ['Light', 'Dawn', 'Dusk', 'Dark'])
    await expect(look.getByRole('button', { name, exact: true })).toBeVisible();
  await expect(look.getByRole('button')).toHaveCount(4);
  await expect(pressed(page, 'Look', 'Dusk')).toHaveAttribute('aria-pressed', 'true');

  // Match my device on a dark device.
  await page.emulateMedia({ colorScheme: 'dark' });
  await segment(page, 'Theme', 'Match my device');
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await expect(theme).toHaveAccessibleDescription('Now Dark, from your device.');
  await expect(page.getByRole('group', { name: 'Look', exact: true })).toHaveCount(0);
});

// AC-183: one check title, three short tests under it (none needs a longer timeout).
test.describe('T3-4: offline, Time of day applies and shows the pending line, then syncs; a refused save shows a Banner; the demo sends nothing', () => {
  test('offline, Time of day applies at once with the pending line, then the save arrives', async ({
    page,
  }) => {
    const pending = page.getByText('Saved on this device. Will sync when online.');
    await page.context().clock.setFixedTime(atHour(10));
    await signUp(page, 'appearance-offline');
    await setAccountTheme(page, 'dark', 'dark');

    // Offline, Time of day applies at once (10:00: light) and the pending line shows.
    await page.context().setOffline(true);
    await segment(page, 'Theme', 'Time of day');
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
    await expect(pending).toBeVisible();
    // Online again, the save arrives and nothing waits any more.
    await page.context().setOffline(false);
    await waitSynced(page);
    await expect.poll(async () => (await serverPreferences(page)).theme).toBe('time');
    await expect(pending).toHaveCount(0);
  });

  test('a refused save shows the failure Banner and the device keeps the tap', async ({ page }) => {
    await page.context().clock.setFixedTime(atHour(10));
    await signUp(page, 'appearance-refused');
    await setAccountTheme(page, 'time', 'light');
    // CON-petcare-001 Problem: 400, code invalid, errors[] with JSON pointers.
    await page.route('**/api/me/preferences', (route) =>
      route.request().method() === 'PUT'
        ? route.fulfill({
            status: 400,
            contentType: 'application/problem+json',
            body: JSON.stringify({
              type: 'https://petcare.pprasai.io/problems/invalid',
              title: 'Invalid request',
              status: 400,
              code: 'invalid',
              errors: [{ path: '/theme', message: 'Invalid option' }],
            }),
          })
        : route.fallback(),
    );
    await segment(page, 'Theme', 'Match my device');
    await expect(page.getByText('Preferences could not be saved.')).toBeVisible();
    await expect(pressed(page, 'Theme', 'Match my device')).toHaveAttribute('aria-pressed', 'true');
    expect((await serverPreferences(page)).theme).toBe('time');
  });

  test('in the demo a theme tap sends no request', async ({ page }) => {
    await page.context().clock.setFixedTime(atHour(10));
    await page.goto('/sign-in');
    await page.getByRole('button', { name: 'Try the demo' }).click();
    await expect(page.getByRole('region', { name: 'Demo mode' })).toBeVisible();
    await page.getByRole('link', { name: 'Settings', exact: true }).click();
    await expect(segmentGroup(page, 'Theme')).toBeVisible();

    const preferenceRequests: string[] = [];
    page.on('request', (r) => {
      if (new URL(r.url()).pathname === '/api/me/preferences') preferenceRequests.push(r.method());
    });
    await segment(page, 'Theme', 'Choose');
    await segment(page, 'Look', 'Dusk');
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dusk');
    await segment(page, 'Theme', 'Match my device');
    await expect(page.getByRole('group', { name: 'Look', exact: true })).toHaveCount(0);
    // The demo copy is the proof the save finished: put the device back to Dark and reload. The demo applies its
    // copy's theme at start, so Match my device comes back pressed only if the first tap wrote it there.
    await page.evaluate(() => localStorage.setItem('petcare-theme', 'dark'));
    await page.reload();
    await expect(pressed(page, 'Theme', 'Match my device')).toHaveAttribute('aria-pressed', 'true');
    expect(preferenceRequests).toEqual([]);
  });
});

// AC-184
test('T3-5: a resize from 390 to 1280 with the Look row open keeps the selection', async ({
  page,
}) => {
  await page.context().clock.setFixedTime(atHour(10));
  await page.setViewportSize({ width: 390, height: 844 });
  await signUp(page, 'appearance-resize');
  await setAccountTheme(page, 'time', 'light');
  await segment(page, 'Theme', 'Choose');
  await segment(page, 'Look', 'Dusk');
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dusk');

  await page.setViewportSize({ width: 1280, height: 800 });
  await animationsSettled(page);
  await expect(segmentGroup(page, 'Look')).toBeVisible();
  await expect(pressed(page, 'Theme', 'Choose')).toHaveAttribute('aria-pressed', 'true');
  await expect(pressed(page, 'Look', 'Dusk')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dusk');
});

// DEF-064, DEF-065 (SPEC-petcare-004 S-25 and §5.7.4): on a wide screen the Preferences save row is a
// sticky panel footer with the card's surface behind it, the note a save shows comes into view, and a
// segmented field wraps inside its field instead of breaking a label across lines.
test('the Preferences save row has a surface, its note comes into view, and a segmented field wraps', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await signUp(page, 'prefs-row');
  await page.getByRole('link', { name: 'Settings' }).first().click();

  const group = segmentGroup(page, 'Date format');
  await expect(group.getByRole('button', { name: 'Year-month-day' })).toBeVisible();
  const layout = await group.evaluate((el) => {
    const field = (el.closest('.fld') ?? el).getBoundingClientRect();
    const box = el.getBoundingClientRect();
    const lines = [...el.querySelectorAll('button')].map((button) => {
      const range = document.createRange();
      range.selectNodeContents(button);
      return new Set([...range.getClientRects()].map((r) => Math.round(r.top))).size;
    });
    return { lines, inside: box.left >= field.left - 0.5 && box.right <= field.right + 0.5 };
  });
  expect.soft(layout.lines).toEqual([1, 1, 1]);
  expect.soft(layout.inside).toBe(true);

  // The form is taller than the card here, so the button is pinned to the card's bottom edge.
  const card = page.locator("[data-area='prefs']");
  const save = page.getByRole('button', { name: 'Save preferences' });
  const pinned = await card.evaluate((el) => {
    el.scrollTop = 0;
    const button = [...el.querySelectorAll('button[type="submit"]')].at(-1) as HTMLElement;
    return {
      overflows: el.scrollHeight > el.clientHeight,
      atEdge:
        Math.abs(button.getBoundingClientRect().bottom - el.getBoundingClientRect().bottom) < 40,
      shadow: getComputedStyle(button).boxShadow,
      surface: getComputedStyle(el).backgroundColor,
    };
  });
  expect(pinned.overflows).toBe(true);
  expect(pinned.atEdge).toBe(true);
  expect.soft(pinned.shadow.startsWith(pinned.surface)).toBe(true);

  await save.click();
  await expect.soft(page.getByText('Preferences saved.')).toBeInViewport();
});
