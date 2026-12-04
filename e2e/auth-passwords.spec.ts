import { expect, test } from '@playwright/test';
import { uniqueEmail } from './support/app';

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
