import { useRef } from 'react';
import { useFormStackStore } from '../../../state/form-stack';

/**
 * One save at a time per form (review S2 F11): a second tap while the first is under way does
 * nothing. The lock lifts when the save ended and the level is still open (a failure or an
 * invalid field); once the save closed its level the sheet is gone, so a late tap cannot repeat it.
 */
export function useSaveOnce(entryId: string): {
  once: (save: () => Promise<void>) => Promise<void>;
} {
  const busy = useRef(false);
  const once = async (save: () => Promise<void>) => {
    if (busy.current) return;
    busy.current = true;
    try {
      await save();
    } finally {
      if (useFormStackStore.getState().entries.some((e) => e.id === entryId)) busy.current = false;
    }
  };
  return { once };
}
