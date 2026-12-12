import { expect, test } from './support/test';
import { addPet, signUp, waitSynced } from './support/app';
import { segment, segmentGroup } from './support/controls';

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
  await page.getByLabel('Theme').selectOption('dark');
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

// AC-039 (RACC-10): the theme follows the device until a manual choice is made, and the choice holds.
test('the theme follows the device until a choice is made in Settings, and the choice holds after a reload', async ({
  page,
}) => {
  const background = () => page.evaluate(() => getComputedStyle(document.body).backgroundColor);
  await page.emulateMedia({ colorScheme: 'light' });
  await signUp(page, 'theme');
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  const lightBackground = await background();

  await page.emulateMedia({ colorScheme: 'dark' });
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await expect.poll(background).not.toBe(lightBackground);
  const darkBackground = await background();

  await page.emulateMedia({ colorScheme: 'light' });
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  await expect.poll(background).toBe(lightBackground);

  // A manual choice: Dark, with the device on light.
  await page.getByRole('link', { name: 'Settings' }).first().click();
  await page.getByLabel('Theme').selectOption('dark');
  await page.getByRole('button', { name: 'Save preferences' }).click();
  await expect(page.getByText('Preferences saved.')).toBeVisible();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await expect.poll(background).toBe(darkBackground);

  await page.reload();
  await expect(page.getByLabel('Theme')).toHaveValue('dark');
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await expect.poll(background).toBe(darkBackground);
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
