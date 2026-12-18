import { expect, test } from './support/test';
import { signUp, uniqueEmail } from './support/app';

const octet = () => Math.floor(Math.random() * 250) + 1;

// Owner, 2026-12-04: every password field has a show/hide eye, and creating a password asks for it twice.
test('sign-up asks for the password twice and every password field can be shown', async ({
  page,
}) => {
  await page.context().setExtraHTTPHeaders({ 'x-forwarded-for': `198.54.${octet()}.${octet()}` });
  await page.goto('/sign-up');
  await page.getByLabel('Your name').fill('Repeat Person');
  await page.getByLabel('Email').fill(uniqueEmail('repeat'));
  const password = page.getByLabel('Password', { exact: true });
  const repeat = page.getByLabel('Repeat password', { exact: true });
  await password.fill('correct-horse-battery');
  await repeat.fill('correct-horse-batterz');
  await page.getByRole('button', { name: 'Create account' }).click();
  await expect(page.getByText('The passwords do not match.')).toBeVisible();
  await expect(page).toHaveURL(/\/sign-up$/);

  // The eye shows and hides each field on its own.
  const eyes = page.getByRole('button', { name: 'Show password' });
  await expect(eyes).toHaveCount(2);
  await eyes.first().click();
  await expect(password).toHaveAttribute('type', 'text');
  await expect(repeat).toHaveAttribute('type', 'password');
  await page.getByRole('button', { name: 'Hide password' }).click();
  await expect(password).toHaveAttribute('type', 'password');

  await repeat.fill('correct-horse-battery');
  await page.getByRole('button', { name: 'Create account' }).click();
  await expect(page.getByRole('navigation', { name: 'Main' })).toBeVisible();
});

test('sign-in has one password field, with the eye and no repeat', async ({ page }) => {
  await page.goto('/sign-in');
  await expect(page.getByRole('button', { name: 'Try the demo' })).toBeVisible();
  await expect(page.getByLabel('Password', { exact: true })).toHaveAttribute('type', 'password');
  await expect(page.getByLabel('Repeat password', { exact: true })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Show password' })).toHaveCount(1);
});

// AC-004 (RACC-10): a wrong password gets a plain message, the email stays, focus goes to the message.
test('a wrong password shows a message, keeps the email and moves focus to the message', async ({
  page,
}) => {
  const errors: string[] = [];
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text());
  });
  // DEF-043: an uncaught exception reaches Playwright only as a pageerror; keep its stack.
  // DEF-085: a value thrown with no stack (a non-Error, or a browser-raised rejection) arrives with
  // stack '' and its description in name/message, so `stack ?? message` printed nothing.
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.stack || `${e.name}: ${e.message}`}`));
  const email = await signUp(page, 'wrongpw');
  await page.getByRole('link', { name: 'Settings', exact: true }).click();
  await page.getByRole('button', { name: 'Sign out' }).click();
  await expect(page).toHaveURL(/sign-in/);

  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password', { exact: true }).fill('not-the-right-password');
  const refused = page.waitForResponse(
    (r) => r.url().includes('/api/auth/') && r.request().method() === 'POST' && r.status() >= 400,
  );
  await page.getByRole('button', { name: 'Sign in' }).click();
  await refused;

  const banner = page.locator('form').getByText('The email or password is not right.');
  await expect(banner).toBeVisible();
  await expect(banner).toBeFocused();
  await expect(page.getByLabel('Email')).toHaveValue(email);
  await expect(page).toHaveURL(/sign-in/);
  // The only console error allowed is the browser's note on the refused request.
  expect(errors.filter((e) => !/status of 4\d\d|Failed to load resource/.test(e))).toEqual([]);
});
