import { Suspense, useEffect, useRef } from 'react';
import type { MessageKey } from '../../../i18n/en';
import { t } from '../../../i18n/t';
import { useFormStackStore } from '../../../state/form-stack';
import type { FormKind, StackEntry } from '../../../state/form-stack';
import { Sheet } from '../../../ui';
import { kindBodies } from './kinds';

const SEGMENTED = '.seg[role="group"]';
const FIELDS = `input:not([type="hidden"]), select, textarea, [data-picker-trigger], ${SEGMENTED}`;

/** The dialog's name for each form: the same words the sheet had before the stack. */
const TITLES: Record<FormKind, { add: MessageKey; edit: MessageKey }> = {
  contact: { add: 'contacts.add', edit: 'contacts.edit' },
  vaccination: { add: 'vaccine.add', edit: 'vaccine.edit' },
  visit: { add: 'visit.add', edit: 'visit.edit' },
  medication: { add: 'med.add', edit: 'med.edit' },
  symptom: { add: 'symptom.add', edit: 'symptom.edit' },
  condition: { add: 'condition.add', edit: 'condition.edit' },
};

/** A picker is empty when its draft value is: its trigger holds no value of its own. */
function pickerEmpty(el: HTMLElement, entryId: string): boolean {
  const key = el.getAttribute('data-picker-trigger') ?? '';
  const field = key.startsWith(`${entryId}:`) ? key.slice(entryId.length + 1) : null;
  if (field === null) return false;
  const entry = useFormStackStore.getState().entries.find((e) => e.id === entryId);
  const value = entry?.draft[field];
  return (
    value === undefined ||
    value === null ||
    value === '' ||
    (Array.isArray(value) && value.length === 0)
  );
}

/**
 * A segmented group is empty when no button is pressed, or the pressed one has the blank value (`data-value=""`).
 * The "Other" button of an unknown stored value counts as a value.
 */
function segmentedEmpty(group: HTMLElement): boolean {
  const pressed = group.querySelector('button[aria-pressed="true"]');
  return !pressed || pressed.getAttribute('data-value') === '';
}

/** A level's first empty field in DOM order, pickers included, else its first field (UQ-10, R-PR2-22). */
function focusFirstField(root: HTMLElement, entryId: string) {
  const fields = [...root.querySelectorAll<HTMLElement>(FIELDS)].filter((el) => !el.hidden);
  const empty = fields.find((el) => {
    if (el.hasAttribute('data-picker-trigger')) return pickerEmpty(el, entryId);
    if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) return el.value === '';
    if (el instanceof HTMLSelectElement) return el.value === '';
    if (el.matches(SEGMENTED)) return segmentedEmpty(el);
    return false;
  });
  // A group cannot take focus: its first button does (UQ-17 puts the error mark there too).
  const target = empty ?? fields[0];
  (target?.matches(SEGMENTED) ? target.querySelector('button') : target)?.focus();
}

/**
 * Rendered after the form body in the same boundary, so it mounts when the body has (a lazy body
 * included). The microtask runs after this commit's effects, `Sheet`'s `showModal` among them: a
 * closed dialog cannot take focus.
 */
function FocusFirst({ entryId }: { entryId: string }) {
  const ref = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    const dialog = ref.current?.closest('dialog');
    queueMicrotask(() => {
      if (dialog instanceof HTMLElement && dialog.hasAttribute('open'))
        focusFirstField(dialog, entryId);
    });
  }, [entryId]);
  return <span ref={ref} hidden />;
}

/**
 * One level of the stack: a `Sheet` of the entry's form, closed only through the store's close.
 * A level that left the store stays here with `open` false, until its exit ends (`onExited`).
 */
export function StackSheet({
  entry,
  open,
  onExited,
}: {
  entry: StackEntry;
  open: boolean;
  onExited: () => void;
}) {
  const Body = kindBodies[entry.kind];
  const store = useFormStackStore;
  if (!Body) return null;
  return (
    <Sheet
      open={open}
      onExited={onExited}
      label={t(TITLES[entry.kind][entry.mode])}
      // The browser never closes a stack sheet by itself: the stack decides (R-PR2-03).
      onCancel={(event) => {
        event.preventDefault();
        store.getState().requestClose(entry.id, 'ui');
      }}
      // Chromium may close a prevented cancel when the form had no user activation: same close.
      onClose={() => store.getState().requestClose(entry.id, 'ui')}
    >
      <Suspense fallback={null}>
        <Body
          entry={entry}
          cancel={() => store.getState().requestClose(entry.id, 'ui')}
          complete={(result) => store.getState().complete(entry.id, result)}
        />
        <FocusFirst entryId={entry.id} />
      </Suspense>
    </Sheet>
  );
}
