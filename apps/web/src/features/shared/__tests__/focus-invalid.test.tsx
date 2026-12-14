// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { useEffect } from 'react';
import type { ReactElement, ReactNode } from 'react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_PREFERENCES } from '@petcare/domain';
import { ContactService } from '../../../application/contact-service';
import { DocumentService } from '../../../application/document-service';
import { EmergencyService } from '../../../application/emergency-service';
import { ExpenseService } from '../../../application/expense-service';
import { HealthService } from '../../../application/health-service';
import { LogService } from '../../../application/log-service';
import { MeasurementService } from '../../../application/measurement-service';
import { PetService } from '../../../application/pet-service';
import type { Services } from '../../../application/services';
import { TodayService } from '../../../application/today-service';
import { useFormStackStore } from '../../../state/form-stack';
import { useSessionStore } from '../../../state/session';
import { MealPresets } from '../../care/MealPresets';
import { MealsList } from '../../care/MealsList';
import { ReminderSheet } from '../../care/ReminderSheet';
import { ContactsPage } from '../../contacts/ContactsPage';
import { DocumentsPanel } from '../../documents/DocumentsPanel';
import { EmergencyCardSheet } from '../../emergency/EmergencyCardSheet';
import { AddExpenseSheet } from '../../expenses/AddExpenseSheet';
import { ConditionsPanel, SymptomsPanel } from '../../health/ConditionsPanel';
import { MedicationsPanel } from '../../health/MedicationsPanel';
import { VaccinationsPanel } from '../../health/VaccinationsPanel';
import { VisitsPanel } from '../../health/VisitsPanel';
import { GroomingForm, MealForm, MedicationForm } from '../../log/CareForms';
import { LogSheet } from '../../log/LogSheet';
import { useLogSheetStore } from '../../log/log-sheet';
import type { LogKind } from '../../../application/log-service';
import { memoryStore } from '../../health/__tests__/memory-store';
import { AddPetWizard } from '../../pets/AddPetWizard';
import { MeasurementsPanel } from '../../pets/MeasurementsPanel';
import { PetForm } from '../../pets/PetForm';
import { PetOverview } from '../../pets/PetOverview';
import { emptyPetForm } from '../../../application/pet-form';
import { FormStackHost } from '../form-stack/FormStackHost';
import { ServicesProvider } from '../services-context';
import { useToastStore } from '../toast';

vi.mock('@tanstack/react-router', () => ({
  Link: ({ children, to }: { children?: ReactNode; to: string }) => <a href={to}>{children}</a>,
  useNavigate: () => vi.fn(),
  useSearch: () => ({}),
  useLocation: (options?: { select?: (l: unknown) => unknown }) => {
    const location = { pathname: '/', searchStr: '', href: '/' };
    return options?.select ? options.select(location) : location;
  },
  // The form stack's host (the forms open through it) reads the router's history and location.
  useRouter: () => ({
    navigate: vi.fn(),
    history: { push: vi.fn(), back: vi.fn() },
    state: { location: { pathname: '/', searchStr: '', href: '/' } },
  }),
}));

// QA-68 (SPEC-petcare-003 5.10.6 S5-5, UQ-17): one row per form that can show a field error. A submit
// with an invalid field shows the error beside the field, marks the field `aria-invalid` and focuses it.
// The rows of the S2-S5 conversions and the form-stack bodies are added by pr2b-09 (which closes AC-163).

beforeAll(() => {
  HTMLDialogElement.prototype.showModal = function showModal() {
    this.setAttribute('open', '');
  };
  HTMLDialogElement.prototype.close = function close() {
    this.removeAttribute('open');
  };
  // jsdom has no popover API either; the picker's panel stands in as a block shown on demand.
  HTMLElement.prototype.showPopover = function showPopover() {
    this.style.display = 'block';
  };
  HTMLElement.prototype.hidePopover = function hidePopover() {
    this.style.display = '';
  };
});
beforeEach(() => {
  useToastStore.getState().dismiss();
});
afterEach(() => {
  cleanup();
  useFormStackStore.getState().clear();
});

const HOUSEHOLD = 'h1';
const PET = '11111111-1111-4111-8111-111111111111';
const FILE = '22222222-2222-4222-8222-222222222222';

interface Seed {
  type: string;
  id: string;
  data: Record<string, unknown>;
}

interface Row {
  form: string;
  seed?: Seed[];
  ui: ReactElement;
  /** A phone-width screen (the default is wide). */
  phone?: boolean;
  /** The button that opens the form, absent when `ui` shows it already. */
  open?: string | RegExp;
  /** The container of the form: a dialog (default) or the form itself. */
  scope?: { role: 'dialog' | 'form'; name: string | RegExp };
  /** Label -> value typed before the submit. */
  fields?: Record<string, string>;
  /** The row makes more than one field invalid; the first in DOM order must still win. */
  two?: boolean;
  /** Other steps before the submit, inside the container. */
  before?: (scope: HTMLElement) => Promise<void> | void;
  /** The submit button, inside the container. */
  submit: string;
  /** The label of the field that must hold the error and the focus. */
  invalid: string;
  /** Finds the invalid field when it has no label of its own (a chip of a group). */
  find?: (scope: HTMLElement) => Promise<HTMLElement>;
}

/** Opens the Log sheet on a form, as the shell does. */
function LogSheetOn({ kind }: { kind: LogKind }) {
  useEffect(() => {
    useLogSheetStore.getState().open({ petId: PET, kind });
    return () => useLogSheetStore.getState().close();
  }, [kind]);
  return <LogSheet />;
}

function servicesOn(store: ReturnType<typeof memoryStore>['store']): Services {
  const ids = { next: () => `0197c8a0-0000-7000-8000-${String(Math.random()).slice(2, 14)}` };
  const health = new HealthService(store, ids);
  const measurements = new MeasurementService(store);
  const documents = new DocumentService(store);
  const expenses = new ExpenseService(store);
  const today = new TodayService(store);
  const files = {
    attach: async () => ({ fileId: FILE }),
    open: async () => null,
    discard: async () => undefined,
  };
  const reducer = { reduce: async (file: File) => file };
  return {
    health,
    measurements,
    documents,
    expenses,
    today,
    files,
    contacts: new ContactService(store),
    pets: new PetService(store, ids),
    emergency: new EmergencyService(store, {
      getLink: async () => null,
      revokeLink: async () => undefined,
    } as never),
    log: new LogService(
      measurements,
      health,
      expenses,
      documents,
      files as never,
      reducer as never,
      store,
      today,
    ),
    sync: { problems: async () => [] },
  } as unknown as Services;
}

async function mount(row: Row) {
  const mem = memoryStore(() => undefined);
  await mem.store.createMany(
    HOUSEHOLD,
    (row.seed ?? []).map((r) => ({ id: r.id, type: r.type as never, data: r.data })),
  );
  useSessionStore
    .getState()
    .setSignedIn(
      { id: 'u1', name: 'Alex', email: 'a@example.test' },
      [{ id: HOUSEHOLD, name: 'Home', role: 'owner' }],
      DEFAULT_PREFERENCES,
    );
  useSessionStore.getState().setActiveHousehold(HOUSEHOLD);
  vi.stubGlobal('matchMedia', () => ({
    matches: !row.phone,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  }));
  render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <ServicesProvider value={servicesOn(mem.store)}>
        {row.ui}
        <FormStackHost />
      </ServicesProvider>
    </QueryClientProvider>,
  );
}

const pet = { type: 'pet', id: PET, data: { name: 'Momo', species: 'dog' } };

const ROWS: Row[] = [
  // ---- The eight that have it ------------------------------------------------------------------
  {
    form: 'ReminderSheet',
    ui: (
      <ReminderSheet
        target={{ mode: 'new', petId: PET, petName: 'Momo' }}
        onClose={() => undefined}
      />
    ),
    scope: { role: 'dialog', name: 'New reminder' },
    fields: { 'Reminder name': '' },
    submit: 'Save reminder',
    invalid: 'Reminder name',
  },
  {
    // Two invalid fields: the name and the cleared date. The first in DOM order gets focus (AC-163).
    form: 'ReminderSheet (two invalid fields)',
    ui: (
      <ReminderSheet
        target={{ mode: 'new', petId: PET, petName: 'Momo' }}
        onClose={() => undefined}
      />
    ),
    scope: { role: 'dialog', name: 'New reminder' },
    fields: { 'Reminder name': '' },
    before: async (scope) => {
      fireEvent.click(within(scope).getByRole('button', { name: 'Once' }));
      fireEvent.change(await within(scope).findByLabelText('Date'), { target: { value: '' } });
    },
    submit: 'Save reminder',
    invalid: 'Reminder name',
    two: true,
  },
  {
    form: 'ContactsPage',
    ui: <ContactsPage />,
    phone: true,
    open: 'Add a contact',
    scope: { role: 'dialog', name: 'Add contact' },
    submit: 'Add contact',
    invalid: 'Name',
  },
  {
    form: 'DocumentsPanel (add)',
    seed: [
      {
        type: 'document',
        id: 'd1',
        data: { petId: PET, title: 'Rabies card', category: 'vetRecord', fileId: FILE },
      },
    ],
    ui: <DocumentsPanel petId={PET} petName="Momo" />,
    open: 'Add a document',
    scope: { role: 'dialog', name: 'Add document' },
    submit: 'Add document',
    invalid: 'File (photo or PDF)',
  },
  {
    form: 'DocumentsPanel (edit)',
    seed: [
      {
        type: 'document',
        id: 'd1',
        data: { petId: PET, title: 'Rabies card', category: 'vetRecord', fileId: FILE },
      },
    ],
    ui: <DocumentsPanel petId={PET} petName="Momo" />,
    open: 'Edit Rabies card',
    scope: { role: 'dialog', name: 'Edit document' },
    fields: { Title: '' },
    submit: 'Save changes',
    invalid: 'Title',
  },
  {
    form: 'AddExpenseSheet',
    ui: <AddExpenseSheet open pets={[]} today="2026-12-06" onClose={() => undefined} />,
    scope: { role: 'dialog', name: 'Add expense' },
    submit: 'Add expense',
    invalid: 'Amount',
  },
  {
    form: 'RecordForm (ConditionsPanel)',
    ui: <ConditionsPanel petId={PET} />,
    open: 'Add a condition',
    scope: { role: 'dialog', name: 'Add condition' },
    submit: 'Add condition',
    invalid: 'Condition name',
  },
  {
    form: 'AddPetWizard',
    ui: <AddPetWizard />,
    submit: 'Save pet',
    invalid: 'Name',
  },
  {
    form: 'MeasurementsPanel',
    ui: <MeasurementsPanel petId={PET} />,
    open: 'Add a measurement',
    scope: { role: 'dialog', name: 'Add measurement' },
    submit: 'Add measurement',
    invalid: 'Value (kg)',
  },
  // ---- The four this sprint adds it to ---------------------------------------------------------
  {
    form: 'PetForm',
    ui: (
      <PetForm
        initial={{ ...emptyPetForm, name: '' }}
        submitLabel="Save"
        onSubmit={async () => undefined}
      />
    ),
    submit: 'Save',
    invalid: 'Pet name',
  },
  {
    form: 'PetOverview archive dialog',
    seed: [pet],
    ui: (
      <PetOverview
        pet={{
          id: PET,
          type: 'pet',
          householdId: HOUSEHOLD,
          version: 1,
          createdBy: 'u1',
          updatedAt: '2026-12-01T10:00:00Z',
          deletedAt: null,
          pending: false,
          data: pet.data,
        }}
      />
    ),
    open: 'Archive pet',
    scope: { role: 'dialog', name: 'Archive Momo?' },
    before: async (scope) => {
      fireEvent.click(
        within(within(scope).getByRole('group', { name: 'Reason' })).getByRole('button', {
          name: 'Passed away',
        }),
      );
      fireEvent.change(await within(scope).findByLabelText('Date'), { target: { value: '' } });
    },
    submit: 'Archive',
    invalid: 'Date',
  },
  {
    form: 'MealPresets',
    seed: [
      {
        type: 'mealPreset',
        id: 'm1',
        data: { petId: PET, foodName: 'Kibble', quantity: 100, quantityUnit: 'g' },
      },
    ],
    ui: <MealPresets petId={PET} petName="Momo" />,
    open: 'Edit the Kibble preset',
    scope: { role: 'form', name: 'Edit the Kibble preset' },
    fields: { Food: '' },
    submit: 'Save preset',
    invalid: 'Food',
  },
  // INC-petcare-002 (05): Add a preset, and the meal editor in Feeding.
  {
    form: 'MealPresets add',
    ui: <MealPresets petId={PET} petName="Momo" />,
    open: 'Add a preset for Momo',
    scope: { role: 'form', name: 'Add a preset' },
    fields: { Food: '' },
    submit: 'Save preset',
    invalid: 'Food',
  },
  {
    form: 'MealsList edit',
    seed: [
      {
        type: 'careLog',
        id: 'c1',
        data: {
          petId: PET,
          kind: 'meal',
          occurredAt: new Date().toISOString(),
          foodName: 'Kibble',
          quantity: 100,
          quantityUnit: 'g',
        },
      },
    ],
    ui: <MealsList petId={PET} petName="Momo" />,
    open: /^Edit the meal Kibble, 100 g at /,
    scope: { role: 'form', name: /^Edit the meal Kibble, 100 g at / },
    fields: { Quantity: '0' },
    submit: 'Save meal',
    invalid: 'Quantity',
  },
  // ---- The Log sheet's forms (CareForms, LogSheet) and the form-stack bodies -------------------
  {
    form: 'MealForm',
    ui: <MealForm petId={PET} petName="Momo" done={() => undefined} />,
    submit: 'Save meal',
    invalid: 'Food',
  },
  {
    form: 'GroomingForm',
    ui: <GroomingForm petId={PET} petName="Momo" done={() => undefined} />,
    submit: 'Save grooming',
    invalid: 'Bath',
    find: (scope) => within(scope).findByRole('button', { name: 'Bath' }),
  },
  {
    form: 'MedicationForm',
    ui: <MedicationForm petId={PET} petName="Momo" done={() => undefined} />,
    submit: 'Save medication',
    invalid: 'Medication',
    find: (scope) => within(scope).findByRole('button', { name: /^Medication/ }),
  },
  {
    form: 'LogSheet note form',
    seed: [pet],
    ui: <LogSheetOn kind="note" />,
    scope: { role: 'dialog', name: 'Log something' },
    submit: 'Save note',
    invalid: 'Note',
  },
  {
    form: 'LogSheet expense form',
    seed: [pet],
    ui: <LogSheetOn kind="expense" />,
    scope: { role: 'dialog', name: 'Log something' },
    submit: 'Save expense',
    invalid: 'Amount',
  },
  {
    form: 'LogSheet visit form',
    seed: [pet],
    ui: <LogSheetOn kind="vet" />,
    scope: { role: 'dialog', name: 'Log something' },
    submit: 'Save visit',
    invalid: 'Reason',
  },
  {
    form: 'VaccinationFormBody',
    ui: <VaccinationsPanel petId={PET} species="dog" />,
    open: 'Add a vaccination',
    scope: { role: 'dialog', name: 'Add vaccination' },
    submit: 'Add vaccination',
    invalid: 'Vaccine',
  },
  {
    form: 'VisitFormBody',
    ui: <VisitsPanel petId={PET} />,
    open: 'Add a visit',
    scope: { role: 'dialog', name: 'Add visit' },
    fields: { Cost: '-1' },
    submit: 'Add visit',
    invalid: 'Cost',
  },
  {
    form: 'MedicationFormBody',
    ui: <MedicationsPanel petId={PET} />,
    open: 'Add a medication',
    scope: { role: 'dialog', name: 'Add medication' },
    submit: 'Add medication',
    invalid: 'Medication',
  },
  {
    form: 'SymptomFormBody',
    ui: <SymptomsPanel petId={PET} />,
    open: 'Add a symptom',
    scope: { role: 'dialog', name: 'Add symptom' },
    submit: 'Add symptom',
    invalid: 'What you noticed',
  },
  {
    form: 'EmergencyCardSheet',
    ui: <EmergencyCardSheet card={null} petId={PET} onClose={() => undefined} />,
    scope: { role: 'form', name: 'What a finder sees' },
    fields: { 'Name to show': 'x'.repeat(101) },
    submit: 'Save card',
    invalid: 'Name to show',
  },
];

describe('S5-5 focus on the first invalid field', () => {
  it.each(ROWS)(
    'S5-5 $form: a failed submit shows the error beside the first invalid field and focuses it',
    async (row) => {
      await mount(row);
      if (row.open) fireEvent.click(await screen.findByRole('button', { name: row.open }));
      const scope = row.scope
        ? await screen.findByRole(row.scope.role, { name: row.scope.name })
        : document.body;
      const submit = await within(scope).findByRole('button', { name: row.submit });
      for (const [label, value] of Object.entries(row.fields ?? {})) {
        fireEvent.change(await within(scope).findByLabelText(label), { target: { value } });
      }
      await row.before?.(scope);
      fireEvent.click(submit);
      const field = row.find
        ? await row.find(scope)
        : await within(scope).findByLabelText(row.invalid);
      await waitFor(() => expect(document.activeElement).toBe(field));
      expect(field.getAttribute('aria-invalid')).toBe('true');
      // The error stands beside the field: in the field's own wrapper.
      const wrapper = field.closest('.fld, .pickfld') as HTMLElement;
      const alert = within(wrapper).getByRole('alert');
      expect(alert.classList.contains('err')).toBe(true);
      // It is the first invalid field in DOM order.
      expect(scope.querySelector('[aria-invalid="true"]')).toBe(field);
      if (row.two)
        expect(scope.querySelectorAll('[aria-invalid="true"]').length).toBeGreaterThan(1);
    },
  );
});
