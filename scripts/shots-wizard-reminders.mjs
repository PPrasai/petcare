// Evidence for DIS-petcare-008: the add-pet wizard's Reminders step, every "Change" panel open,
// at 390 and 1280. Usage: node scripts/shots-wizard-reminders.mjs <outDir> [baseUrl]
import { chromium } from '@playwright/test';

const out = process.argv[2] ?? '.aeom/evidence';
const base = process.argv[3] ?? 'http://localhost:4273';
const browser = await chromium.launch();
for (const [w, h] of [
  [390, 844],
  [1280, 800],
]) {
  const ctx = await browser.newContext({
    baseURL: base,
    viewport: { width: w, height: h },
    extraHTTPHeaders: { 'x-forwarded-for': `198.51.${w % 250}.${Date.now() % 250}` },
  });
  const page = await ctx.newPage();
  await page.goto('/sign-up');
  await page.getByLabel('Your name').fill('Shot Person');
  await page.getByLabel('Email').fill(`shot-${w}-${Date.now()}@example.test`);
  await page.getByLabel('Password', { exact: true }).fill('correct-horse-battery');
  await page.getByLabel('Repeat password', { exact: true }).fill('correct-horse-battery');
  await page.getByRole('button', { name: 'Create account' }).click();
  await page.getByRole('navigation', { name: 'Main' }).waitFor();
  await page.getByRole('link', { name: 'Add a pet' }).first().click();
  await page.getByLabel('Name', { exact: true }).fill('Momo');
  await page.getByRole('button', { name: 'Continue' }).click();
  await page.getByRole('button', { name: 'Continue' }).click();
  await page.getByRole('heading', { name: /Reminders for Momo/ }).waitFor();
  const ch = page.getByRole('button', { name: /Change$/ });
  while ((await ch.count()) > 0) await ch.first().click();
  await page.screenshot({
    path: `${out}/wizard-reminders-${process.argv[4] ?? 'before'}-${w}.png`,
    fullPage: true,
  });
  await ctx.close();
}
await browser.close();
