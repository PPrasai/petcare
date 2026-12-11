import { expect, test } from './support/test';
import { signUp } from './support/app';
import { setAccountTheme } from './support/matrix';
import { appBaseURL } from './support/base-url';

// SPEC-petcare-003 §5.11.2 T1-5 (AC-170, QA-70): the account's theme becomes the device's at sign-in and at start.
// One describe per slice; T2's blocks (pr3-06t) follow this one.
test.describe('T1 theme modes', () => {
  test.describe('T1-5: an account set to dusk shows dusk on a device that stored light, and keeps both the adopted zone and dusk in Kathmandu', () => {
    test('part 1: on a device that stored light', async ({ page, browser }) => {
      // An account set to dusk, signed in on a device that stored light.
      const email = await signUp(page, 'modes');
      await setAccountTheme(page, 'dusk', 'dusk');

      const device = await browser.newContext({ baseURL: appBaseURL() });
      try {
        await device.addInitScript(() => {
          try {
            localStorage.setItem('petcare-theme', 'light');
          } catch {
            // No storage: the account's theme decides.
          }
        });
        const other = await device.newPage();
        await other.goto('/sign-in');
        await other.getByLabel('Email').fill(email);
        await other.getByLabel('Password', { exact: true }).fill('correct-horse-battery');
        await other.getByRole('button', { name: 'Sign in' }).click();
        await expect(other.getByRole('navigation', { name: 'Main' })).toBeVisible();
        await expect(other.locator('html')).toHaveAttribute('data-theme', 'dusk');
      } finally {
        await device.close();
      }
    });

    test('part 2: Kathmandu keeps the adopted zone and dusk', async ({ browser }) => {
      // A device in Kathmandu and a fresh account, so the time-zone adoption runs first (§5.11.2:
      // an account already set to dusk is not an untouched default and would never adopt).
      const kathmandu = await browser.newContext({
        baseURL: appBaseURL(),
        timezoneId: 'Asia/Kathmandu',
      });
      try {
        const zoned = await kathmandu.newPage();
        await signUp(zoned, 'modes-ktm');
        // The account adopts the zone the device reports. Chromium's ICU names Kathmandu by its legacy
        // alias Asia/Katmandu, so compare with what this page reports, and check that is Kathmandu.
        const deviceZone = await zoned.evaluate(
          () => Intl.DateTimeFormat().resolvedOptions().timeZone,
        );
        expect(['Asia/Kathmandu', 'Asia/Katmandu']).toContain(deviceZone);
        await expect
          .poll(
            async () => (await (await zoned.request.get('/api/me')).json()).preferences.timeZone,
          )
          .toBe(deviceZone);
        await setAccountTheme(zoned, 'dusk', 'dusk');
        const me = await (await zoned.request.get('/api/me')).json();
        expect(me.preferences).toMatchObject({ timeZone: deviceZone, theme: 'dusk' });
        await expect(zoned.locator('html')).toHaveAttribute('data-theme', 'dusk');
      } finally {
        await kathmandu.close();
      }
    });
  });
});
