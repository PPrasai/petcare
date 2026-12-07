import { useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import type { Schedule } from '@petcare/domain';
import type { StoredRecord } from '../../application/ports/record-store';
import { t } from '../../i18n/t';
import { Button, Dialog, Line } from '../../ui';
import { useCan, useHouseholdId } from '../shared/permissions';
import { useToastStore } from '../shared/toast';
import { useServices } from '../shared/services-context';
import { useToday } from './hooks';
import { effectiveConditions, isResolved, medsForCondition } from './health-links';

/** A medication whose course is still on: no end day, or an end day of today or later. */
const isCurrent = (med: StoredRecord, today: string): boolean => {
  const end = (med.data.schedule as { endOn?: string | null } | null | undefined)?.endOn;
  return !end || end >= today;
};

/**
 * Marking a condition resolved (SPEC-petcare-003 5.8.1). One handler serves the Conditions card
 * and the journal heading: it sets `resolvedOn`, then, when current medications are linked to
 * the condition, opens a dialog that offers "End today" for each. Nothing ends by itself.
 */
export function useResolveCondition(petId: string): {
  resolve: (condition: StoredRecord) => Promise<void>;
  dialog: ReactNode;
} {
  const { health } = useServices();
  const householdId = useHouseholdId();
  const today = useToday();
  const canEndMeds = useCan('update', 'medication');
  const show = useToastStore((st) => st.show);
  const [open, setOpen] = useState<{
    name: string;
    meds: StoredRecord[];
    /** The other open issues or conditions each medication is also for (Q4). */
    also: Record<string, string[]>;
  } | null>(null);
  const body = useRef<HTMLDivElement>(null);
  const count = open?.meds.length ?? 0;
  // The condition whose dialog was open: after Done, focus goes back to its row or heading
  // (the "Mark resolved" button that opened it no longer exists once the condition is resolved).
  const returnTo = useRef<string | null>(null);

  // Focus goes to the first button of the dialog, and again when a row leaves the list.
  useEffect(() => {
    if (open) body.current?.querySelector('button')?.focus();
  }, [open, count]);

  useEffect(() => {
    if (open || returnTo.current === null) return;
    const id = returnTo.current;
    returnTo.current = null;
    for (const el of document.querySelectorAll<HTMLElement>(`[data-condition-focus="${id}"]`)) {
      el.focus();
      if (document.activeElement === el) break;
    }
  }, [open]);

  // A failed write shows the toast the app uses for it and leaves the screen as it was.
  const resolve = async (condition: StoredRecord) => {
    try {
      await health.update('condition', condition.id, { resolvedOn: today });
      if (!canEndMeds) return;
      const [all, symptoms, conditions] = await Promise.all([
        health.list('medication', householdId, petId),
        health.list('symptomEntry', householdId, petId),
        health.list('condition', householdId, petId),
      ]);
      // Linked to the issue or to one of its symptoms (S3-3, S3-9).
      const meds = medsForCondition(condition.id, all, symptoms, conditions).filter((m) =>
        isCurrent(m, today),
      );
      if (meds.length > 0) {
        const names = new Map(conditions.filter((c) => !isResolved(c)).map((c) => [c.id, c]));
        const also = Object.fromEntries(
          meds.map((m) => [
            m.id,
            effectiveConditions(m, symptoms, conditions)
              .filter((id) => id !== condition.id && names.has(id))
              .map((id) => String(names.get(id)?.data.name)),
          ]),
        );
        returnTo.current = condition.id;
        setOpen({ name: String(condition.data.name), meds, also });
      }
    } catch {
      show(t('form.saveFailed'));
    }
  };

  const endToday = (med: StoredRecord) => {
    const schedule = med.data.schedule as Schedule;
    void health
      .update('medication', med.id, { schedule: { ...schedule, endOn: today } })
      .then(() => setOpen((o) => (o ? { ...o, meds: o.meds.filter((m) => m.id !== med.id) } : o)))
      .catch(() => show(t('form.saveFailed')));
  };

  const dialog = (
    <Dialog
      open={open !== null}
      title={t('condition.endMedsTitle', { name: open?.name ?? '' })}
      onClose={() => setOpen(null)}
    >
      <div ref={body}>
        {open && open.meds.length > 0 ? (
          <ul>
            {open.meds.map((m) => (
              <li key={m.id}>
                <Line
                  as="div"
                  title={String(m.data.name)}
                  actions={
                    <Button
                      variant="secondary"
                      aria-label={t('condition.endMedLabel', { med: String(m.data.name) })}
                      onClick={() => endToday(m)}
                    >
                      {t('condition.endMed')}
                    </Button>
                  }
                />
                {(open.also[m.id] ?? []).length > 0 ? (
                  <p className="muted">
                    {t('condition.alsoFor', { names: (open.also[m.id] ?? []).join(', ') })}
                  </p>
                ) : null}
              </li>
            ))}
          </ul>
        ) : null}
        <div className="acts">
          <Button onClick={() => setOpen(null)}>{t('ui.done')}</Button>
        </div>
      </div>
    </Dialog>
  );
  return { resolve, dialog };
}
