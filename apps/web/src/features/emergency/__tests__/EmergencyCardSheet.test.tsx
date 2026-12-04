// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import type { Services } from '../../../application/services';
import type { StoredRecord } from '../../../application/ports/record-store';
import { ServicesProvider } from '../../shared/services-context';
import { EmergencyCardSheet, finderSees } from '../EmergencyCardSheet';

// QA-49 (DIS-petcare-010 E3): the contact is obvious in Edit card.
afterEach(cleanup);

const mount = (card: StoredRecord | null) =>
  render(
    <ServicesProvider value={{ emergency: {} } as unknown as Services}>
      <EmergencyCardSheet card={card} petId="p1" onClose={() => undefined} />
    </ServicesProvider>,
  );

const box = (name: string) => screen.getByLabelText(name, { exact: true }) as HTMLInputElement;
const field = (name: string) => screen.getByLabelText(name) as HTMLInputElement;
const sees = () => screen.getByTestId('finder-sees');
const warn = () =>
  screen.queryByText(`Finders can't call you. Tick "My phone number" so they can.`);

describe('EmergencyCardSheet (QA-49)', () => {
  it('ticks the phone and the name when a phone is first typed, once per opening', () => {
    mount(null);
    expect(box('My phone number').checked).toBe(false);
    expect(box('My name').checked).toBe(false);
    expect(sees().textContent).toBe('Finders will see: Photo, Name, and Species');
    expect(sees().getAttribute('aria-live')).toBe('polite');
    expect(warn()).not.toBeNull();

    fireEvent.change(field('Phone number to show'), { target: { value: '+1 555 0100' } });
    expect(box('My phone number').checked).toBe(true);
    expect(box('My name').checked).toBe(true);
    // The name is ticked but empty, so it is not listed.
    expect(sees().textContent).toBe('Finders will see: Photo, Name, Species, and My phone number');
    expect(warn()).toBeNull();

    // Unticking sticks: typing more does not tick it again.
    fireEvent.click(box('My phone number'));
    fireEvent.change(field('Phone number to show'), { target: { value: '+1 555 01009' } });
    expect(box('My phone number').checked).toBe(false);
    expect(sees().textContent).toBe('Finders will see: Photo, Name, and Species');
    expect(warn()).not.toBeNull();

    // Clearing and typing again in the same opening does not tick it either.
    fireEvent.change(field('Phone number to show'), { target: { value: '' } });
    fireEvent.change(field('Phone number to show'), { target: { value: '5' } });
    expect(box('My phone number').checked).toBe(false);
  });

  it('lists the name, phone and notes only when ticked and filled', () => {
    mount(null);
    fireEvent.change(field('Name to show'), { target: { value: 'Sam' } });
    fireEvent.change(field('Phone number to show'), { target: { value: '555' } });
    expect(sees().textContent).toBe(
      'Finders will see: Photo, Name, Species, My name, and My phone number',
    );
  });

  it('keeps the saved ticks of a card whose phone was already saved', () => {
    const card = {
      id: 'c1',
      data: { visibleFields: ['name'], ownerPhone: '555', ownerDisplayName: '' },
    } as unknown as StoredRecord;
    mount(card);
    fireEvent.change(field('Phone number to show'), { target: { value: '5556' } });
    expect(box('My phone number').checked).toBe(false);
    expect(box('My name').checked).toBe(false);
    expect(sees().textContent).toBe('Finders will see: Name');
  });

  it('says so when nothing would be listed', () => {
    const card = { id: 'c1', data: { visibleFields: [] } } as unknown as StoredRecord;
    mount(card);
    expect(sees().textContent).toBe('Finders will see only that this pet has a card.');
  });
});

describe('finderSees', () => {
  it('keeps form order and drops empty text fields', () => {
    expect(
      finderSees(['notes', 'ownerPhone', 'name', 'photo'], {
        ownerDisplayName: '',
        ownerPhone: ' ',
        notes: 'Shy',
      }),
    ).toEqual(['photo', 'name', 'notes']);
  });
});
