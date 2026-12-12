// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { emptyPetForm } from '../../../application/pet-form';
import { PetForm } from '../PetForm';

// QA-52 (b), SPEC-petcare-003 5.7.9 (DIS-petcare-017): `focusField` puts focus in that input.
afterEach(cleanup);

const mount = (focusField?: 'microchipId') =>
  render(
    <PetForm
      initial={{ ...emptyPetForm, name: 'Momo' }}
      submitLabel="Save"
      onSubmit={async () => undefined}
      {...(focusField ? { focusField } : {})}
    />,
  );

describe('PetForm focusField', () => {
  it('focuses the Microchip number input once mounted', async () => {
    mount('microchipId');
    const input = screen.getByLabelText('Microchip number');
    await vi.waitFor(() => expect(document.activeElement).toBe(input));
  });

  it('moves no focus of its own without it, so the sheet keeps its default order', async () => {
    mount();
    await Promise.resolve();
    expect(document.activeElement).toBe(document.body);
  });
});

// S5-1, S5-2, S5-3 (SPEC-petcare-003 5.10.6): sex and neutered are segmented, size and species are pickers; the
// stored values are the same, and a value this bundle does not know shows as "Other" and is kept.
describe('PetForm fixed lists', () => {
  const press = (group: string, name: string) =>
    fireEvent.click(
      within(screen.getByRole('group', { name: group })).getByRole('button', { name }),
    );

  it('saves the same values as before from the segmented sex and neutered fields', async () => {
    const onSubmit = vi.fn(async () => undefined);
    render(
      <PetForm
        initial={{ ...emptyPetForm, name: 'Momo' }}
        submitLabel="Save"
        onSubmit={onSubmit}
      />,
    );
    press('Sex', 'Female');
    press('Neutered or spayed', 'Yes');
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(onSubmit).toHaveBeenCalled());
    const [values] = onSubmit.mock.calls[0] as unknown as [typeof emptyPetForm];
    expect(values.sex).toBe('female');
    expect(values.neutered).toBe('yes');
    expect(values.species).toBe(emptyPetForm.species);
    expect(values.sizeCategory).toBe('');
  });

  it('gives Sex and Neutered a full-width row each, not a two-column row2 (DEF-036)', () => {
    render(
      <PetForm
        initial={{ ...emptyPetForm, name: 'Momo' }}
        submitLabel="Save"
        onSubmit={async () => undefined}
      />,
    );
    for (const name of ['Sex', 'Neutered or spayed']) {
      expect(screen.getByRole('group', { name }).closest('.row2')).toBeNull();
    }
  });

  it('names species and size as pickers with the stored value shown', () => {
    render(
      <PetForm
        initial={{ ...emptyPetForm, name: 'Momo', sizeCategory: 'large' }}
        submitLabel="Save"
        onSubmit={async () => undefined}
      />,
    );
    expect(screen.getByRole('button', { name: /^Species/ })).toHaveProperty('type', 'button');
    expect(screen.getByRole('button', { name: /^Size.*Large/ })).toBeTruthy();
  });

  it('shows an unknown stored sex as a disabled Other, keeps it on save, and replaces it once one is picked', async () => {
    const onSubmit = vi.fn(async () => undefined);
    render(
      <PetForm
        initial={{ ...emptyPetForm, name: 'Momo', sex: 'future' as never }}
        submitLabel="Save"
        onSubmit={onSubmit}
      />,
    );
    const other = within(screen.getByRole('group', { name: 'Sex' })).getByRole('button', {
      name: 'Other',
    });
    expect(other.getAttribute('aria-disabled')).toBe('true');
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
    expect((onSubmit.mock.calls[0] as unknown as [{ sex: string }])[0].sex).toBe('future');
    press('Sex', 'Male');
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(2));
    expect((onSubmit.mock.calls[1] as unknown as [{ sex: string }])[0].sex).toBe('male');
  });
});
