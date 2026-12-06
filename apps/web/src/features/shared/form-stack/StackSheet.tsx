import { useEffect, useRef } from 'react';
import { t } from '../../../i18n/t';
import { useFormStackStore } from '../../../state/form-stack';
import type { StackEntry } from '../../../state/form-stack';
import { Sheet } from '../../../ui';
import { kindBodies } from './kinds';

const FIELDS = 'input:not([type="hidden"]), select, textarea, [data-picker-trigger]';

/** A level's first empty field in DOM order, else its first field (UQ-10, R-PR2-22). */
function focusFirstField(root: HTMLElement) {
  const fields = [...root.querySelectorAll<HTMLElement>(FIELDS)].filter((el) => !el.hidden);
  const empty = fields.find((el) => {
    if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) return el.value === '';
    if (el instanceof HTMLSelectElement) return el.value === '';
    return false;
  });
  (empty ?? fields[0])?.focus();
}

/** One level of the stack: a `Sheet` of the entry's form, closed only through the store's close. */
export function StackSheet({ entry }: { entry: StackEntry }) {
  const Body = kindBodies[entry.kind];
  const store = useFormStackStore;
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const sheet = ref.current?.closest('dialog');
    if (sheet instanceof HTMLElement) focusFirstField(sheet);
  }, []);
  if (!Body) return null;
  return (
    <Sheet
      open
      label={t(`stack.thing.${entry.kind}`)}
      // The browser never closes a stack sheet by itself: the stack decides (R-PR2-03).
      onCancel={(event) => {
        event.preventDefault();
        store.getState().requestClose(entry.id, 'ui');
      }}
      // Chromium may close a prevented cancel when the form had no user activation: same close.
      onClose={() => store.getState().requestClose(entry.id, 'ui')}
    >
      <div ref={ref}>
        <Body
          entry={entry}
          cancel={() => store.getState().requestClose(entry.id, 'ui')}
          complete={(result) => store.getState().complete(entry.id, result)}
        />
      </div>
    </Sheet>
  );
}
