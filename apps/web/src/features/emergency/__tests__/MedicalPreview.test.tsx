// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render, waitFor } from '@testing-library/react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_PREFERENCES } from '@petcare/domain';
import { petToForm } from '../../../application/pet-form';
import type { StoredRecord } from '../../../application/ports/record-store';
import type { Services } from '../../../application/services';
import { useSessionStore } from '../../../state/session';
import { ServicesProvider } from '../../shared/services-context';
import { EmergencyPanel } from '../EmergencyPanel';

// SPEC-petcare-003 5.8.2, CON-003 2.7.8: the S-33 medical preview leaves issues out.
beforeAll(() => {
  HTMLDialogElement.prototype.showModal = function showModal() {
    this.setAttribute('open', '');
  };
  HTMLDialogElement.prototype.close = function close() {
    this.removeAttribute('open');
  };
});
afterEach(cleanup);

const rec = (type: string, data: Record<string, unknown>): StoredRecord =>
  ({
    id: `${type}-${String(data.name)}`,
    type,
    householdId: 'h1',
    version: 1,
    createdBy: 'u1',
    deletedAt: null,
    data: { petId: 'p1', ...data },
  }) as unknown as StoredRecord;

const pet = rec('pet', { name: 'Momo', species: 'dog' });
pet.id = 'p1';
const card = rec('emergencyCard', {
  name: 'card',
  isLost: false,
  visibleFields: ['name', 'allergies', 'conditions'],
});

beforeEach(() => {
  vi.stubGlobal('matchMedia', () => ({
    matches: false,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  }));
  useSessionStore
    .getState()
    .setSignedIn(
      { id: 'u1', name: 'Alex', email: 'a@example.test' },
      [{ id: 'h1', name: 'Home', role: 'owner' }],
      DEFAULT_PREFERENCES,
    );
  useSessionStore.getState().setActiveHousehold('h1');
});

describe('S-33 medical preview', () => {
  it('lists open allergies and chronic or other conditions, never an issue or a kind it does not know', async () => {
    const conditions = [
      rec('condition', { kind: 'allergy', name: 'Chicken' }),
      rec('condition', { kind: 'chronic', name: 'Asthma' }),
      rec('condition', { kind: 'other', name: 'Heart murmur' }),
      rec('condition', { kind: 'issue', name: 'Ear itch' }),
      rec('condition', { kind: 'somethingNew', name: 'Mystery' }),
    ];
    render(
      <QueryClientProvider client={new QueryClient()}>
        <ServicesProvider
          value={
            {
              emergency: {
                get: async () => card,
                getLink: async () => null,
                listActivity: async () => ({ scanCount: 0, scans: [], replies: [], notes: [] }),
                lostPetIds: async () => [],
              },
              measurements: { list: async () => [] },
              health: { list: async (type: string) => (type === 'condition' ? conditions : []) },
              files: { open: async () => null },
              pets: { formValues: petToForm },
            } as unknown as Services
          }
        >
          <EmergencyPanel pet={pet} snapshot={{ newSince: null, news: null }} />
        </ServicesProvider>
      </QueryClientProvider>,
    );
    await waitFor(() => expect(document.querySelector('.tags')).not.toBeNull());
    const tags = [...document.querySelectorAll('.tags > *')].map((e) => e.textContent);
    expect(tags.join('|')).toContain('Asthma');
    expect(tags.join('|')).toContain('Heart murmur');
    expect(tags.join('|')).toContain('Chicken');
    expect(tags.join('|')).not.toContain('Ear itch');
    expect(tags.join('|')).not.toContain('Mystery');
  });
});
