// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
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
import type { RecordStore, StoredRecord } from '../../../application/ports/record-store';
import { RemovalService } from '../../../application/removal-service';
import type { Services } from '../../../application/services';
import { TodayService } from '../../../application/today-service';
import type { MessageKey } from '../../../i18n/en';
import { t } from '../../../i18n/t';
import { useSessionStore } from '../../../state/session';
import { ReminderSheet } from '../../care/ReminderSheet';
import { MealPresets } from '../../care/MealPresets';
import { ContactsPage } from '../../contacts/ContactsPage';
import { DocumentsPanel } from '../../documents/DocumentsPanel';
import { EmergencyCardSheet } from '../../emergency/EmergencyCardSheet';
import { HomePage } from '../../home/HomePage';
import { AddPetWizard } from '../../pets/AddPetWizard';
import { PetOverview } from '../../pets/PetOverview';
import { CareLists } from '../../care/CareLists';
import { EmergencyPanel } from '../../emergency/EmergencyPanel';
import { AddExpenseSheet } from '../../expenses/AddExpenseSheet';
import { ConditionsPanel, SymptomsPanel } from '../../health/ConditionsPanel';
import { MedicationsPanel } from '../../health/MedicationsPanel';
import { VaccinationsPanel } from '../../health/VaccinationsPanel';
import { VisitsPanel } from '../../health/VisitsPanel';
import { LogSheet } from '../../log/LogSheet';
import { useLogSheetStore } from '../../log/log-sheet';
import type { LogKind } from '../../../application/log-service';
import { MeasurementsPanel } from '../../pets/MeasurementsPanel';
import { usePetPhoto } from '../../pets/PetPhoto';
import { CarePane } from '../../pets/ProfilePanes';
import { SyncPage } from '../../sync/SyncPage';
import { ConflictService } from '../../../application/conflict-service';
import { PetPhotoService } from '../../../application/photo-service';
import type { ConflictItem } from '../../../application/ports/remote-api';
import { memoryStore } from '../../health/__tests__/memory-store';
import { FormStackHost } from '../form-stack/FormStackHost';
import { ServicesProvider } from '../services-context';
import { useToastStore } from '../toast';

// The screens that link or navigate need a router; none of these rows follows a link.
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

// QA-63 (SPEC-petcare-003 5.9.5 and 5.9.6, P1-5.5 and P1-6.5): a write that rejects is never silent.
// The file is table-driven: each row is one local write call site with a service whose write
// rejects, and says what the user then sees. P1-5 made the table and its two lost-mode rows; P1-6
// adds a row per remaining call site to ROWS (R-PR1-29): each row names the message key it
// expects, and may add `nothingWritten` to assert that its store holds no new or changed record.
//
// A row runs after the shared setup below. It mounts what it tests, performs the action, and checks
// its message with `inlineFailure` (a form that stays open with its values) or `toastFailure`. The
// shared afterEach then checks that nothing was left as an unhandled rejection.

interface Row {
  /** The call site, as the spec names it. */
  site: string;
  /** The message key the row expects to see (`form.saveFailed`, `wizard.saveFailed`, ...). */
  message: MessageKey;
  /** Mounts, acts, and checks the message with `inlineFailure(scope, message)` or `toastFailure(message)`. */
  run: (message: MessageKey) => Promise<void>;
  /** Asserts the store holds no new or changed record; runs after `run`. Omit when the service is a rejecting mock. */
  nothingWritten?: () => Promise<void> | void;
}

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

const unhandled: unknown[] = [];
const onUnhandled = (reason: unknown) => unhandled.push(reason);
beforeEach(() => {
  unhandled.length = 0;
  process.on('unhandledRejection', onUnhandled);
  useToastStore.getState().dismiss();
  vi.stubGlobal('matchMedia', () => ({
    matches: false,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  }));
});
afterEach(async () => {
  cleanup();
  // An unhandled rejection is reported after the microtasks that follow it have run.
  await new Promise((done) => setTimeout(done, 25));
  process.off('unhandledRejection', onUnhandled);
  expect(unhandled, 'a rejected write was left unhandled').toEqual([]);
});

/** The inline message of a form that stays open: the row's message as an alert inside `scope`. */
async function inlineFailure(scope: HTMLElement, key: MessageKey) {
  const alert = await within(scope).findByRole('alert');
  expect(alert.textContent).toBe(t(key));
}

/** The row's message as the toast. */
async function toastFailure(key: MessageKey, vars: Record<string, string | number> = {}) {
  await waitFor(() => expect(useToastStore.getState().message).toBe(t(key, vars)));
}

// ---- Shared helpers: a store whose writes reject, real services over it, and a form row ---------

/** A store that serves `seed` and rejects every write (but those in `allow`), counting the attempts. */
function rejectingStore(seed: StoredRecord[], allow: string[] = []) {
  const attempts: string[] = [];
  const boom = (name: string) => async () => {
    attempts.push(name);
    if (allow.includes(name)) return undefined as never;
    throw new Error(`store refused ${name}`);
  };
  const store: RecordStore = {
    list: async (type, householdId) =>
      seed.filter((r) => r.type === type && r.householdId === householdId),
    get: async (type, id) => seed.find((r) => r.type === type && r.id === id),
    create: boom('create'),
    createMany: boom('createMany'),
    writeMany: boom('writeMany'),
    update: boom('update'),
    remove: boom('remove'),
    restore: boom('restore'),
  };
  return { store, seed, attempts };
}
let backing = rejectingStore([]);

/** A seeded record of the household `h1`. */
function rec(type: string, id: string, data: Record<string, unknown>): StoredRecord {
  return {
    id,
    type,
    householdId: 'h1',
    version: 1,
    createdBy: 'u1',
    updatedAt: '2026-12-01T10:00:00Z',
    deletedAt: null,
    pending: false,
    data,
  } as unknown as StoredRecord;
}

/** nothingWritten for a row on the rejecting store: the write was tried, and the store is as seeded. */
async function writeWasRefused() {
  expect(backing.attempts.length, 'the write never reached the store').toBeGreaterThan(0);
  const types = [...new Set(backing.seed.map((r) => r.type))];
  for (const type of types) {
    expect(await backing.store.list(type, 'h1')).toEqual(
      backing.seed.filter((r) => r.type === type),
    );
  }
}

/** Record references are uuids in the shared schemas. */
const PET = '11111111-1111-4111-8111-111111111111';
const COND = '33333333-3333-4333-8333-333333333333';
const FILE = '22222222-2222-4222-8222-222222222222';

/** Services that replace the real ones; a function gets the row's rejecting store. */
type Extra = Record<string, unknown> | ((store: RecordStore) => Record<string, unknown>);

let nextId = 0;
/** The real services over the rejecting store; `extra` replaces or adds a service. */
function realServices(extra: Record<string, unknown> = {}): Services {
  const { store } = backing;
  const ids = { next: () => `id${++nextId}` };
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
    photos: new PetPhotoService(store, files as never, reducer as never),
    removal: new RemovalService(store),
    emergency: new EmergencyService(store, {} as never),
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
    ...extra,
  } as unknown as Services;
}

function signIn() {
  useSessionStore
    .getState()
    .setSignedIn(
      { id: 'u1', name: 'Alex', email: 'a@example.test' },
      [{ id: 'h1', name: 'Home', role: 'owner' }],
      DEFAULT_PREFERENCES,
    );
  useSessionStore.getState().setActiveHousehold('h1');
}

/** Renders `ui` over the real services on the rejecting store, on a wide screen (an Edit button per row). */
function mountUi(ui: ReactElement, extra: Extra = {}, wide = true) {
  signIn();
  vi.stubGlobal('matchMedia', () => ({
    matches: wide,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  }));
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <ServicesProvider
        value={realServices(typeof extra === 'function' ? extra(backing.store) : extra)}
      >
        {ui}
        <FormStackHost />
      </ServicesProvider>
    </QueryClientProvider>,
  );
}

interface SheetSpec {
  site: string;
  seed?: StoredRecord[];
  ui: ReactElement;
  /** The button that opens the sheet (an Add or Edit control); absent when `ui` shows it already. */
  open?: string;
  /** The sheet's accessible name. */
  dialog: string;
  /** What carries that name: a modal dialog (default), or a bare form the parent sheet holds. */
  role?: 'dialog' | 'form';
  /** A phone-width screen (the default is wide). */
  phone?: boolean;
  /** Label -> typed value; every edit is a real change, since an edit with no change writes nothing. */
  fields: Record<string, string>;
  /** The button that saves, or a function that does it another way (a picked file). */
  submit: string | ((sheet: HTMLElement) => void | Promise<void>);
  /** Opens the sheet without a button (the Log sheet opens from a store). */
  opener?: () => void;
  message?: MessageKey;
  extra?: Extra;
}

/** A form in a sheet: it shows the message inline, stays open with what was typed, and writes nothing. */
function sheetRow(spec: SheetSpec): Row {
  return {
    site: spec.site,
    message: spec.message ?? 'form.saveFailed',
    run: async (message) => {
      backing = rejectingStore(spec.seed ?? []);
      mountUi(spec.ui, spec.extra, !spec.phone);
      if (spec.open) fireEvent.click(await screen.findByRole('button', { name: spec.open }));
      if (spec.opener) act(spec.opener);
      const sheet = await screen.findByRole(spec.role ?? 'dialog', { name: spec.dialog });
      // The form is there once its save control is (the Log sheet loads its pet first).
      if (typeof spec.submit === 'string') {
        await within(sheet).findByRole('button', { name: spec.submit });
      }
      for (const [label, value] of Object.entries(spec.fields)) {
        fireEvent.change(within(sheet).getByLabelText(label), { target: { value } });
      }
      if (typeof spec.submit === 'string') {
        fireEvent.click(within(sheet).getByRole('button', { name: spec.submit }));
      } else {
        await spec.submit(sheet);
      }
      await inlineFailure(sheet, message);
      expect(sheet.isConnected && (spec.role === 'form' || sheet.hasAttribute('open'))).toBe(true);
      for (const [label, value] of Object.entries(spec.fields)) {
        expect((within(sheet).getByLabelText(label) as HTMLInputElement).value).toBe(value);
      }
      expect(useToastStore.getState().message).toBeNull();
    },
    nothingWritten: writeWasRefused,
  };
}

/** One form of the Log sheet (CareForms and LogSheet), opened on the pet `PET` through the sheet's store. */
function logRow(kind: LogKind, fields: Record<string, string>, submit: SheetSpec['submit']): Row {
  return sheetRow({
    site: `${kind === 'meal' || kind === 'walk' || kind === 'grooming' || kind === 'medication' ? 'CareForms' : 'LogSheet'}: ${kind}`,
    seed: [rec('pet', PET, { name: 'Momo', species: 'dog' })],
    ui: <LogSheet />,
    opener: () => useLogSheetStore.getState().open({ petId: PET, kind }),
    dialog: 'Log something',
    fields,
    submit,
  });
}

const pickPhoto = async (sheet: HTMLElement) => {
  fireEvent.change(await within(sheet).findByLabelText('Choose a photo'), {
    target: { files: [new File(['x'], 'momo.png', { type: 'image/png' })] },
  });
};

/** The Log medication picker (S4): the name is typed into its search box and taken as "Use “name”", then saved. */
const medicated = async (sheet: HTMLElement) => {
  await within(sheet).findByRole('button', { name: 'Save medication' });
  // The wide Log sheet's rail has a Medication button too, so the picker is found by its focus key.
  fireEvent.click(sheet.querySelector('[data-picker-trigger="log:medication"]') as HTMLElement);
  fireEvent.change(within(sheet).getByRole('combobox', { name: 'Search Medication' }), {
    target: { value: 'Amoxicillin' },
  });
  fireEvent.click(within(sheet).getByRole('option', { name: 'Use “Amoxicillin”' }));
  fireEvent.click(within(sheet).getByRole('button', { name: 'Save medication' }));
};

const groomed = async (sheet: HTMLElement) => {
  fireEvent.click(await within(sheet).findByRole('button', { name: 'Bath' }));
  fireEvent.click(within(sheet).getByRole('button', { name: 'Save grooming' }));
};

const PET_RECORD = rec('pet', PET, { name: 'Momo', species: 'dog' });
const DAILY = { tz: 'UTC', kind: 'daily', times: ['00:00'], startOn: '2026-01-01' };

interface ToastSpec {
  site: string;
  seed?: StoredRecord[];
  /** Store writes that succeed (a delete whose Undo is the write under test). */
  allow?: string[];
  message: MessageKey;
  vars?: Record<string, string | number>;
  ui: ReactElement;
  extra?: Extra;
  phone?: boolean;
  /** Does what the user does; the toast is then awaited. */
  act: () => void | Promise<void>;
  /** False when the write under test is not a store write (the conflict store's mark). */
  storeWrite?: boolean;
  /** Extra checks once the toast shows (the screen stays as it was). */
  after?: () => void | Promise<void>;
}

/** A write whose failure is the toast `message`, not an inline text. */
function toastRow(spec: ToastSpec): Row {
  return {
    site: spec.site,
    message: spec.message,
    run: async (message) => {
      backing = rejectingStore(spec.seed ?? [], spec.allow);
      mountUi(spec.ui, spec.extra, !spec.phone);
      await spec.act();
      await toastFailure(message, spec.vars);
      await spec.after?.();
    },
    ...(spec.storeWrite === false ? {} : { nothingWritten: writeWasRefused }),
  };
}

/**
 * An Undo that fails (P16-04): the write behind the toast succeeds on an in-memory store, whose
 * `remove` then refuses; the toast says `form.undoActionFailed`.
 */
function undoRow(spec: {
  site: string;
  seed?: StoredRecord[];
  ui: ReactElement;
  phone?: boolean;
  /** Does what the user does until the toast with Undo shows. */
  act: () => void | Promise<void>;
}): Row {
  return {
    site: `Undo: ${spec.site}`,
    message: 'form.undoActionFailed',
    run: async (message) => {
      const mem = memoryStore(() => undefined);
      await mem.store.createMany(
        'h1',
        (spec.seed ?? []).map((r) => ({ id: r.id, type: r.type, data: r.data })),
      );
      const refused = async () => {
        throw new Error('store refused remove');
      };
      backing = { store: { ...mem.store, remove: refused }, seed: [], attempts: [] };
      mountUi(spec.ui, {}, !spec.phone);
      await spec.act();
      await waitFor(() => expect(useToastStore.getState().undo).not.toBeNull());
      act(() => useToastStore.getState().undo?.());
      await toastFailure(message);
    },
  };
}

/** The Undo of one Log sheet form: fill it, save it, then Undo. */
function logUndoRow(
  kind: LogKind,
  fields: Record<string, string>,
  submit: SheetSpec['submit'],
): Row {
  return undoRow({
    site: `LogSheet or CareForms: ${kind}`,
    seed: [PET_RECORD],
    ui: <LogSheet />,
    act: async () => {
      act(() => useLogSheetStore.getState().open({ petId: PET, kind }));
      const sheet = await screen.findByRole('dialog', { name: 'Log something' });
      if (typeof submit === 'string') await within(sheet).findByRole('button', { name: submit });
      for (const [label, value] of Object.entries(fields)) {
        fireEvent.change(within(sheet).getByLabelText(label), { target: { value } });
      }
      if (typeof submit === 'string') {
        fireEvent.click(within(sheet).getByRole('button', { name: submit }));
      } else {
        await submit(sheet);
      }
    },
  });
}

const click = async (name: string | RegExp, role: 'button' | 'switch' = 'button') => {
  fireEvent.click(await screen.findByRole(role, { name }));
};

function PhotoHarness({ pet }: { pet: StoredRecord }) {
  const photo = usePetPhoto(pet);
  return (
    <>
      {photo.fileInput}
      {photo.badge}
      {photo.addButton}
    </>
  );
}

const conflict: ConflictItem = {
  id: 'c1',
  householdId: 'h1',
  recordType: 'pet',
  recordId: PET,
  field: 'name',
  keptValue: 'Momo',
  replacedValue: 'Mo',
  replacedBy: 'u2',
  winningBy: 'u1',
  reason: 'concurrentFieldEdit',
  createdAt: '2026-12-01T10:00:00Z',
  resolvedAt: null,
};

// ---- The two lost-mode writes of S-33 (P1-5.5) -----------------------------------------------

const pet = {
  id: 'p1',
  type: 'pet',
  householdId: 'h1',
  version: 1,
  createdBy: 'u1',
  data: { name: 'Momo', species: 'dog' },
} as unknown as StoredRecord;

function mountEmergency(lost: boolean, emergency: Record<string, unknown>) {
  signIn();
  const card = {
    id: 'c1',
    type: 'emergencyCard',
    householdId: 'h1',
    version: 1,
    createdBy: 'u1',
    data: { petId: 'p1', isLost: lost, lostSince: '2026-12-01T10:00:00Z', visibleFields: ['name'] },
  } as unknown as StoredRecord;
  const api = {
    get: async () => card,
    getLink: async () => ({ url: 'https://app.test/e/tag', createdAt: '2026-12-01T10:00:00Z' }),
    listActivity: async () => ({ scanCount: 0, scans: [], replies: [], notes: [] }),
    ...emergency,
  };
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <ServicesProvider
        value={
          {
            emergency: api,
            measurements: { list: async () => [] },
            health: { list: async () => [] },
            files: { open: async () => null },
            pets: { formValues: () => ({}) },
          } as unknown as Services
        }
      >
        <EmergencyPanel pet={pet} snapshot={{ newSince: null, news: null }} />
      </ServicesProvider>
    </QueryClientProvider>,
  );
}

const ROWS: Row[] = [
  {
    site: 'EmergencyPanel: LostSheet markLost',
    message: 'form.saveFailed',
    run: async (message) => {
      const markLost = vi.fn().mockRejectedValue(new Error('store'));
      mountEmergency(false, { markLost });
      fireEvent.click(await screen.findByRole('button', { name: 'Mark Momo as lost' }));
      const sheet = await screen.findByRole('dialog', { name: 'Mark Momo as lost' });
      fireEvent.change(within(sheet).getByLabelText('Message for a finder'), {
        target: { value: 'Please call me' },
      });
      fireEvent.click(within(sheet).getByRole('button', { name: 'Mark as lost' }));
      await inlineFailure(sheet, message);
      expect(markLost).toHaveBeenCalledWith('h1', 'p1', 'Please call me');
      // The sheet stays open and keeps the typed message; no success toast.
      expect(sheet.hasAttribute('open')).toBe(true);
      expect((within(sheet).getByLabelText('Message for a finder') as HTMLInputElement).value).toBe(
        'Please call me',
      );
      expect(useToastStore.getState().message).toBeNull();
    },
  },
  {
    site: 'EmergencyPanel: Turn off lost mode markFound',
    message: 'form.saveFailed',
    run: async (message) => {
      const markFound = vi.fn().mockRejectedValue(new Error('store'));
      mountEmergency(true, { markFound });
      await screen.findByTestId('emergency-link'); // a link exists, so a success would open the dialog
      fireEvent.click(screen.getByRole('button', { name: 'Turn off lost mode' }));
      await toastFailure(message);
      expect(markFound).toHaveBeenCalledTimes(1);
      expect(screen.getByRole('button', { name: 'Turn off lost mode' })).toBeTruthy();
      expect(screen.queryByRole('dialog', { name: 'Momo is home!' })).toBeNull();
    },
  },

  // ---- The 13 forms: inline form.saveFailed, the sheet stays open with what was typed ----------
  sheetRow({
    site: 'VaccinationsPanel: edit a vaccination',
    seed: [rec('vaccination', 'v1', { petId: PET, vaccineName: 'Rabies', givenOn: '2026-05-01' })],
    ui: <VaccinationsPanel petId={PET} species="dog" />,
    open: 'Edit Rabies',
    dialog: 'Edit vaccination',
    fields: { Vaccine: 'Rabies booster' },
    submit: 'Save changes',
  }),
  sheetRow({
    site: 'VaccinationsPanel: add a vaccination',
    ui: <VaccinationsPanel petId={PET} species="dog" />,
    open: 'Add a vaccination',
    dialog: 'Add vaccination',
    fields: { Vaccine: 'Rabies' },
    submit: 'Add vaccination',
  }),
  sheetRow({
    site: 'MedicationsPanel: add a medication',
    ui: <MedicationsPanel petId={PET} />,
    open: 'Add a medication',
    dialog: 'Add medication',
    fields: { Medication: 'Amoxicillin' },
    submit: 'Add medication',
  }),
  sheetRow({
    site: 'VisitsPanel: add a visit',
    ui: <VisitsPanel petId={PET} />,
    open: 'Add a visit',
    dialog: 'Add visit',
    fields: { Reason: 'Checkup' },
    submit: 'Add visit',
  }),
  sheetRow({
    site: 'ConditionsPanel: add a condition',
    ui: <ConditionsPanel petId={PET} />,
    open: 'Add a condition',
    dialog: 'Add condition',
    fields: { 'Condition name': 'Ear infection' },
    submit: 'Add condition',
  }),
  sheetRow({
    site: 'ConditionsPanel: add a symptom',
    ui: <SymptomsPanel petId={PET} />,
    open: 'Add a symptom',
    dialog: 'Add symptom',
    fields: { 'What you noticed': 'Limping' },
    submit: 'Add symptom',
  }),
  sheetRow({
    site: 'MeasurementsPanel: add a measurement',
    ui: <MeasurementsPanel petId={PET} />,
    open: 'Add a measurement',
    dialog: 'Add measurement',
    fields: { 'Value (kg)': '12' },
    submit: 'Add measurement',
  }),
  sheetRow({
    site: 'ContactsPage: add a contact',
    ui: <ContactsPage />,
    phone: true,
    open: 'Add a contact',
    dialog: 'Add contact',
    fields: { Name: 'Dr Lee' },
    submit: 'Add contact',
  }),
  sheetRow({
    site: 'DocumentsPanel: edit a document',
    seed: [
      rec('document', 'd1', {
        petId: PET,
        title: 'Rabies card',
        category: 'vetRecord',
        fileId: FILE,
      }),
    ],
    ui: <DocumentsPanel petId={PET} petName="Momo" />,
    open: 'Edit Rabies card',
    dialog: 'Edit document',
    fields: { Title: 'Rabies card 2026' },
    submit: 'Save changes',
  }),
  sheetRow({
    site: 'ReminderSheet: new reminder',
    ui: (
      <ReminderSheet
        target={{ mode: 'new', petId: PET, petName: 'Momo' }}
        onClose={() => undefined}
      />
    ),
    dialog: 'New reminder',
    fields: { 'Reminder name': 'Brush teeth' },
    submit: 'Save reminder',
  }),
  sheetRow({
    site: 'AddExpenseSheet: add an expense',
    ui: <AddExpenseSheet open pets={[]} today="2026-12-06" onClose={() => undefined} />,
    dialog: 'Add expense',
    fields: { Amount: '12.50' },
    submit: 'Add expense',
  }),
  sheetRow({
    site: 'EmergencyCardSheet: save the card',
    ui: <EmergencyCardSheet card={null} petId={PET} onClose={() => undefined} />,
    dialog: 'What a finder sees',
    role: 'form',
    fields: { 'Name to show': 'Alex' },
    submit: 'Save card',
  }),
  sheetRow({
    site: 'MealPresets: edit a preset',
    seed: [
      rec('mealPreset', 'm1', {
        petId: PET,
        foodName: 'Kibble',
        quantity: 100,
        quantityUnit: 'g',
      }),
    ],
    ui: <MealPresets petId={PET} petName="Momo" />,
    open: 'Edit the Kibble preset',
    dialog: 'Edit the Kibble preset',
    role: 'form',
    fields: { Food: 'Wet food' },
    submit: 'Save preset',
  }),

  // ---- CareForms and LogSheet: nine forms, each speaks inline ----------------------------------
  logRow('meal', { Food: 'Kibble', Quantity: '100' }, 'Save meal'),
  logRow('walk', {}, '15 min'),
  logRow('grooming', {}, groomed),
  logRow('medication', {}, medicated),
  logRow('weight', {}, 'Save weight'),
  logRow('note', { Note: 'Limping a little' }, 'Save note'),
  logRow('expense', { Amount: '12.50' }, 'Save expense'),
  logRow('vet', { Reason: 'Check-up' }, 'Save visit'),
  logRow('photo', {}, pickPhoto),

  // ---- Own-message sites and the formerly silent ones: a toast, the screen stays as it was ----
  toastRow({
    site: 'CareLists: the active switch (was silent)',
    seed: [rec('reminder', 'r1', { petId: PET, title: 'Walk', active: true, schedule: DAILY })],
    message: 'form.saveFailed',
    ui: <CareLists pet={PET_RECORD} today={null} />,
    act: () => click('Walk reminder', 'switch'),
    after: () =>
      expect(
        screen.getByRole('switch', { name: 'Walk reminder' }).getAttribute('aria-checked'),
      ).toBe('true'),
  }),
  toastRow({
    site: 'ProfilePanes: Done on a task (was silent)',
    seed: [
      PET_RECORD,
      rec('reminder', 'r1', { petId: PET, title: 'Walk', active: true, schedule: DAILY }),
    ],
    message: 'form.saveFailed',
    ui: <CarePane pet={PET_RECORD} />,
    act: async () => {
      fireEvent.click(await screen.findByLabelText('More actions: Walk (Momo)'));
      await click('Done');
    },
    after: () => expect(screen.getAllByText('Walk').length).toBeGreaterThan(0),
  }),
  toastRow({
    site: 'ProfilePanes: Skip on a task (was silent)',
    seed: [
      PET_RECORD,
      rec('careRoutine', 'r1', {
        petId: PET,
        kind: 'walk',
        title: 'Walk',
        active: true,
        schedule: DAILY,
      }),
    ],
    message: 'form.saveFailed',
    ui: <CarePane pet={PET_RECORD} />,
    act: async () => {
      fireEvent.click(await screen.findByLabelText('More actions: Walk (Momo)'));
      await click('Skip');
    },
  }),
  toastRow({
    site: 'SyncPage: restore a reviewed value (was silent)',
    seed: [PET_RECORD],
    message: 'form.saveFailed',
    ui: <SyncPage />,
    extra: (store) => ({
      conflicts: new ConflictService(
        { list: async () => [conflict], markResolved: async () => undefined },
        store,
        {} as never,
      ),
    }),
    act: () => click('Restore the replaced value of name'),
  }),
  toastRow({
    site: 'removal: a delete that fails (form.deleteFailed)',
    seed: [rec('vaccination', 'v1', { petId: PET, vaccineName: 'Rabies', givenOn: '2026-05-01' })],
    message: 'form.deleteFailed',
    vars: { name: 'Rabies' },
    ui: <VaccinationsPanel petId={PET} species="dog" />,
    act: () => click('Delete Rabies'),
  }),
  toastRow({
    site: 'removal: an Undo that fails (form.undoFailed)',
    seed: [rec('vaccination', 'v1', { petId: PET, vaccineName: 'Rabies', givenOn: '2026-05-01' })],
    allow: ['remove'],
    message: 'form.undoFailed',
    vars: { name: 'Rabies' },
    ui: <VaccinationsPanel petId={PET} species="dog" />,
    act: async () => {
      await click('Delete Rabies');
      await waitFor(() => expect(useToastStore.getState().message).toBe('Deleted Rabies'));
      act(() => useToastStore.getState().undo?.());
    },
  }),
  toastRow({
    site: 'PetPhoto: set a photo (photo.failed)',
    seed: [PET_RECORD],
    message: 'photo.failed',
    ui: <PhotoHarness pet={PET_RECORD} />,
    act: async () => {
      fireEvent.change(await screen.findByTestId('pet-photo-input'), {
        target: { files: [new File(['x'], 'momo.png', { type: 'image/png' })] },
      });
    },
  }),
  toastRow({
    site: 'PetPhoto: remove the photo (photo.failed)',
    seed: [rec('pet', PET, { name: 'Momo', species: 'dog', photoFileId: FILE })],
    message: 'photo.failed',
    ui: <PhotoHarness pet={rec('pet', PET, { name: 'Momo', species: 'dog', photoFileId: FILE })} />,
    act: async () => {
      fireEvent.click(await screen.findByLabelText('Change Momo’s photo'));
      await click('Remove photo');
    },
  }),

  toastRow({
    site: 'ResolveFlow: Mark resolved (form.saveFailed)',
    seed: [rec('condition', COND, { petId: PET, name: 'Ear infection', kind: 'other' })],
    message: 'form.saveFailed',
    ui: <ConditionsPanel petId={PET} />,
    act: () => click('Mark resolved: Ear infection'),
  }),
  toastRow({
    site: 'ResolveFlow: End today on a linked medication (form.saveFailed)',
    seed: [
      rec('condition', COND, { petId: PET, name: 'Ear infection', kind: 'other' }),
      rec('medication', 'm1', {
        petId: PET,
        name: 'Ear drops',
        conditionId: COND,
        schedule: DAILY,
      }),
    ],
    message: 'form.saveFailed',
    // Resolving the condition succeeds, so the dialog opens; the medication's end date then fails.
    extra: (store) => {
      const real = new HealthService(store, { next: () => 'id' });
      return {
        health: new Proxy(real, {
          get: (target, key) => {
            if (key === 'update') {
              return (type: string, id: string, fields: Record<string, unknown>) =>
                type === 'condition'
                  ? Promise.resolve(undefined)
                  : target.update(type as never, id, fields);
            }
            const value = Reflect.get(target, key) as unknown;
            return typeof value === 'function' ? value.bind(target) : value;
          },
        }),
      };
    },
    ui: <ConditionsPanel petId={PET} />,
    act: async () => {
      await click('Mark resolved: Ear infection');
      await click('End today: Ear drops');
    },
    after: () => expect(screen.getByRole('button', { name: 'End today: Ear drops' })).toBeTruthy(),
  }),
  toastRow({
    site: 'PetOverview: Archive pet (form.saveFailed)',
    seed: [PET_RECORD],
    message: 'form.saveFailed',
    ui: <PetOverview pet={PET_RECORD} />,
    act: async () => {
      await click('Archive pet');
      await click('Archive');
    },
  }),
  {
    site: 'AddPetWizard: Save pet (wizard.saveFailed, inline)',
    message: 'wizard.saveFailed',
    run: async (message) => {
      backing = rejectingStore([]);
      mountUi(<AddPetWizard />);
      fireEvent.change(await screen.findByLabelText('Name'), { target: { value: 'Momo' } });
      fireEvent.click(screen.getByRole('button', { name: 'Save pet' }));
      const alert = await screen.findByRole('alert');
      expect(alert.textContent).toBe(t(message, { name: 'Momo' }));
      // The wizard keeps what was typed, so the person can try again.
      expect((screen.getByLabelText('Name') as HTMLInputElement).value).toBe('Momo');
    },
    nothingWritten: writeWasRefused,
  },

  toastRow({
    site: 'HomePage: tick a task (home.checkFailed)',
    seed: [
      PET_RECORD,
      rec('reminder', 'r1', { petId: PET, title: 'Walk', active: true, schedule: DAILY }),
    ],
    message: 'home.checkFailed',
    ui: <HomePage />,
    phone: true,
    act: async () => {
      fireEvent.click(await screen.findByRole('button', { name: /^Mark done: Walk/ }));
    },
  }),

  // ---- Sites that were silent and are not any more (P16-02, P16-03) ----------------------------
  sheetRow({
    site: 'PetOverview: Edit details (P16-02)',
    seed: [PET_RECORD],
    ui: <PetOverview pet={PET_RECORD} />,
    open: 'Edit details',
    dialog: 'Edit Momo',
    fields: { Colour: 'Black' },
    submit: 'Save changes',
  }),
  toastRow({
    site: 'MealPresets: remove a preset (form.deleteFailed)',
    seed: [
      rec('mealPreset', 'm1', { petId: PET, foodName: 'Kibble', quantity: 100, quantityUnit: 'g' }),
    ],
    message: 'form.deleteFailed',
    vars: { name: 'the Kibble preset' },
    ui: <MealPresets petId={PET} petName="Momo" />,
    act: () => click('Remove the Kibble preset'),
  }),
  toastRow({
    site: 'MedicationsPanel: give a dose',
    seed: [rec('medication', COND, { petId: PET, name: 'Ear drops', schedule: DAILY })],
    message: 'form.saveFailed',
    ui: <MedicationsPanel petId={PET} />,
    act: async () => {
      const gives = await screen.findAllByRole('button', {
        name: /^Mark Ear drops at .* as given$/,
      });
      fireEvent.click(gives[0] as HTMLElement);
    },
  }),
  toastRow({
    site: 'PetOverview: Restore pet (the success toast waits for the write)',
    seed: [rec('pet', PET, { name: 'Momo', species: 'dog', archivedAt: '2026-12-01T10:00:00Z' })],
    message: 'form.saveFailed',
    ui: (
      <PetOverview
        pet={rec('pet', PET, { name: 'Momo', species: 'dog', archivedAt: '2026-12-01T10:00:00Z' })}
      />
    ),
    act: () => click('Restore pet'),
  }),
  toastRow({
    site: 'ProfilePanes: snooze a task',
    seed: [
      PET_RECORD,
      rec('careRoutine', 'r1', {
        petId: PET,
        kind: 'walk',
        title: 'Walk',
        active: true,
        schedule: DAILY,
      }),
    ],
    message: 'form.saveFailed',
    ui: <CarePane pet={PET_RECORD} />,
    act: async () => {
      fireEvent.click(await screen.findByLabelText('More actions: Walk (Momo)'));
      await click('Snooze 1 hour');
    },
  }),
  toastRow({
    site: 'SyncPage: Keep as is (conflicts.dismiss)',
    storeWrite: false,
    seed: [PET_RECORD],
    message: 'form.saveFailed',
    ui: <SyncPage />,
    extra: (store) => ({
      conflicts: new ConflictService(
        {
          list: async () => [conflict],
          markResolved: async () => {
            throw new Error('store refused markResolved');
          },
        },
        store,
        {} as never,
      ),
    }),
    act: () => click('Keep name as is'),
  }),
  toastRow({
    site: 'SyncPage: a restore whose dismiss fails (P16-12)',
    storeWrite: false,
    seed: [PET_RECORD],
    allow: ['update'],
    message: 'form.saveFailed',
    ui: <SyncPage />,
    extra: (store) => ({
      conflicts: new ConflictService(
        {
          list: async () => [conflict],
          markResolved: async () => {
            throw new Error('store refused markResolved');
          },
        },
        store,
        {} as never,
      ),
    }),
    act: () => click('Restore the replaced value of name'),
  }),
  {
    site: 'AddPetWizard: the photo fails, so photo.failed stays on screen (P16-05)',
    message: 'photo.failed',
    run: async (message) => {
      backing = { store: memoryStore(() => undefined).store, seed: [], attempts: [] };
      vi.stubGlobal(
        'URL',
        Object.assign(URL, { createObjectURL: () => 'blob:x', revokeObjectURL: () => undefined }),
      );
      mountUi(<AddPetWizard />, {
        photos: {
          set: async () => {
            throw new Error('photo refused');
          },
        },
      });
      fireEvent.change(await screen.findByLabelText('Name'), { target: { value: 'Momo' } });
      fireEvent.change(await screen.findByTestId('wizard-photo-input'), {
        target: { files: [new File(['x'], 'momo.png', { type: 'image/png' })] },
      });
      fireEvent.click(screen.getByRole('button', { name: 'Save pet' }));
      await toastFailure(message);
      // The pet is saved, so no "joined the family" toast may replace the photo message.
      await new Promise((done) => setTimeout(done, 50));
      expect(useToastStore.getState().message).toBe(t(message));
    },
  },

  // ---- Undo that fails: one toast, form.undoActionFailed (P16-04) -------------------------------
  logUndoRow('meal', { Food: 'Kibble', Quantity: '100' }, 'Save meal'),
  logUndoRow('walk', {}, '15 min'),
  logUndoRow('grooming', {}, groomed),
  logUndoRow('medication', {}, medicated),
  logUndoRow('weight', {}, 'Save weight'),
  logUndoRow('note', { Note: 'Limping a little' }, 'Save note'),
  logUndoRow('expense', { Amount: '12.50' }, 'Save expense'),
  logUndoRow('vet', { Reason: 'Check-up' }, 'Save visit'),
  logUndoRow('photo', {}, pickPhoto),
  undoRow({
    site: 'HomePage: Undo a tick',
    seed: [
      PET_RECORD,
      rec('reminder', 'r1', { petId: PET, title: 'Walk', active: true, schedule: DAILY }),
    ],
    ui: <HomePage />,
    phone: true,
    act: async () => {
      fireEvent.click(await screen.findByRole('button', { name: /^Mark done: Walk/ }));
    },
  }),
];

describe('a failed local write speaks (QA-63)', () => {
  it.each(ROWS)('$site', async ({ message, run, nothingWritten }) => {
    await run(message);
    await nothingWritten?.();
  });
});
