import { expect, test } from './support/test';
import type { ElementHandle } from './support/test';
import { addPet, signUp } from './support/app';
import { openVaccinationForm } from './support/controls';

// QA-77, SPEC-petcare-003 §5.12.2 M2-9 (AC-200, PF-4). Written from the SPEC and the frozen item; red until
// pr4-05-overlays (`@supports not (overlay: auto)` sets a closing dialog's transition durations to 0s).
// WebKit has no `overlay` property: a closing dialog leaves the top layer at once and cannot show an exit in
// place, so its exit is instant. This spec runs on the `webkit` project only (its `testMatch`, WAVES §9 S-36),
// with `no-preference`, where Chromium would run the exit.
test.use({ reducedMotion: 'no-preference' });
test.skip(({ browserName }) => browserName !== 'webkit', 'M2-9 is a WebKit case');

test('M2-9: on WebKit a sheet closes at once', async ({ page }) => {
  await signUp(page, 'm2w');
  await addPet(page, 'Momo');
  await page.getByRole('tab', { name: 'Health' }).click();
  const dialog = await openVaccinationForm(page);
  const handle = (await dialog.elementHandle()) as ElementHandle<HTMLElement> | null;
  if (!handle) throw new Error('the sheet has no element');

  await page.keyboard.press('Escape');
  // The next evaluate: no exit is left to wait for, and no wait is made here (a poll would hide a slow exit).
  // A form-stack sheet leaves the document when its exit ends (SPEC-petcare-003 §5.12.2, "The form stack": the
  // host drops the StackSheet on `onExited`), and a node out of the document has no computed `display` (""). Gone
  // is hidden, as in motion-overlays.spec.ts.
  expect(
    await handle.evaluate((el) => (el.isConnected ? getComputedStyle(el).display : 'none')),
  ).toBe('none');
});
