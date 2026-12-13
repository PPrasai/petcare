import { t } from '../../i18n/t';
import type { StoredRecord } from '../../application/ports/record-store';
import { useServices } from '../shared/services-context';
import { useToastStore } from '../shared/toast';

/**
 * Like `useRemoval` (a toast with Undo, no confirm dialog), and it tells the caller when Undo has
 * finished so focus can go to the restored row, because the toast's Undo button is gone by then
 * (UQ-10). `onUndone` gets the restored record's id, or null when the restore failed.
 */
export function useCareRemoval(
  onUndone: (restoredId: string | null) => void,
): (record: StoredRecord, name: string) => Promise<boolean> {
  const { removal } = useServices();
  const show = useToastStore((s) => s.show);
  return async (record, name) => {
    try {
      await removal.remove(record);
    } catch {
      show(t('form.deleteFailed', { name }));
      return false;
    }
    show(t('form.deleted', { name }), {
      undo: () => {
        removal
          .restore(record)
          .then(() => onUndone(record.id))
          .catch(() => {
            show(t('form.undoFailed', { name }));
            onUndone(null);
          });
      },
    });
    return true;
  };
}
