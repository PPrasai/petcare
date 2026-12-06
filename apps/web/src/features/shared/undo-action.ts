import { t } from '../../i18n/t';
import { useToastStore } from './toast';

/**
 * The Undo of a toast: runs `run`, and when it fails says so with a toast (P16-04). The failure
 * is never an unhandled rejection.
 */
export function undoAction(run: () => Promise<unknown>): () => void {
  return () => {
    void run().catch(() => useToastStore.getState().show(t('form.undoActionFailed')));
  };
}
