import { expect, test } from './support/test';
import { addPet, openDetails, openDisclosure, signUp, waitSynced } from './support/app';
import { segment } from './support/controls';

// CAP-04: pet profiles, edit, archive and restore, including offline.
test('add, edit, archive and restore a pet; data survives a reload and reaches the server', async ({
  page,
}) => {
  await signUp(page, 'pets');
  await page.getByRole('link', { name: 'Add a pet' }).first().click();
  await page.getByLabel('Name', { exact: true }).fill('Momo');
  await page.getByRole('button', { name: 'Continue' }).click();
  await page.getByLabel('Breed (optional)').fill('Terrier');
  await page.getByRole('group', { name: 'Sex' }).getByRole('button', { name: 'Female' }).click();
  await page.getByRole('button', { name: 'Spayed or neutered' }).click();
  await page.getByLabel('Birthday', { exact: true }).fill('2020-03-04');
  await page.getByLabel('Microchip number').fill('985112003456789');
  await page.getByRole('button', { name: 'Save pet' }).click();

  await expect(page.getByRole('heading', { level: 1, name: 'Momo' })).toBeVisible();
  await openDetails(page);
  await expect(page.getByText('Terrier', { exact: true })).toBeVisible();
  await expect(page.getByText('2020-03-04')).toBeVisible();
  await expect(page.getByText('985112003456789')).toBeVisible();

  // The edit sheet still reaches every field the wizard leaves out.
  await page.getByRole('button', { name: 'Edit details' }).first().click();
  await page.getByLabel('Mixed breed').check();
  await page.getByLabel('Date of birth is an estimate').check();
  await page.getByLabel('Insurance provider').fill('PetSure');
  await page.getByRole('button', { name: 'Save changes' }).click();
  await expect(page.getByText('Terrier · Mixed breed')).toBeVisible();
  await expect(page.getByText('2020-03-04 (estimated)')).toBeVisible();
  await expect(page.getByText('PetSure')).toBeVisible();

  await page.getByRole('button', { name: 'Edit details' }).first().click();
  await page.getByLabel('Colour').fill('Brindle');
  await page.getByLabel('Insurance provider').fill('');
  await page.getByRole('button', { name: 'Save changes' }).click();
  await expect(page.getByText('Brindle')).toBeVisible();
  await expect(page.getByText('PetSure')).toHaveCount(0);

  await waitSynced(page);
  const pull = await (await page.request.get('/api/sync/pull')).json();
  const pet = pull.changes.find((c: { type: string }) => c.type === 'pet');
  expect(pet.data).toMatchObject({
    name: 'Momo',
    breed: 'Terrier',
    colour: 'Brindle',
    neutered: true,
  });
  expect(pet.data.insurance).toBeUndefined();

  await page.getByRole('button', { name: 'Archive pet' }).click();
  await segment(page, 'Reason', 'Rehomed');
  await page.getByRole('button', { name: 'Archive', exact: true }).click();
  await expect(page.getByText('This pet is archived')).toBeVisible();
  await page.reload();
  await openDetails(page);
  await expect(page.getByText('This pet is archived')).toBeVisible();
  await page.getByRole('link', { name: 'Home', exact: true }).first().click();
  await openDisclosure(page, 'Archived pets');
  await page.getByRole('link', { name: 'Momo' }).first().click();
  await openDetails(page);
  await page.getByRole('button', { name: 'Restore pet' }).click();
  await expect(page.getByText('This pet is archived')).toHaveCount(0);
});

test('a pet created offline appears at once and syncs when back online', async ({
  page,
  context,
}) => {
  await signUp(page, 'petsoff');
  await context.setOffline(true);
  await addPet(page, 'Biralo');
  await expect(page.getByTestId('pending-count')).toHaveAttribute('data-count', '1');
  await context.setOffline(false);
  await waitSynced(page);
  const pull = await (await page.request.get('/api/sync/pull')).json();
  expect(pull.changes.map((c: { data: { name?: string } }) => c.data.name)).toContain('Biralo');
});
