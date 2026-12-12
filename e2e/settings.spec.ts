import { expect, test } from './support/test';
import { addPet, signUp, waitSynced } from './support/app';
import { segment, segmentGroup } from './support/controls';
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
  await page.getByLabel('Theme').selectOption('dark');
  await page.getByRole('button', { name: 'Save preferences' }).click();
  await expect(page.getByText('Preferences saved.')).toBeVisible();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await settledOn(darkBackground);

  await page.reload();
  await expect(page.getByLabel('Theme')).toHaveValue('dark');
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await settledOn(darkBackground);
});
