// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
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
