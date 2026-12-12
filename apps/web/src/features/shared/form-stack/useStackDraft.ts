import { useCallback } from 'react';
import { useFormStackStore } from '../../../state/form-stack';
import type { Json } from '../../../state/form-stack';

type Draft = Record<string, Json>;
const EMPTY: Draft = {};

/**
 * A stack form's values. They live in the store (not in component state) so a kept or restored
 * stack shows what was typed; `set` merges a patch, and the first one that differs marks it dirty.
 */
export function useStackDraft(id: string): [Draft, (patch: Draft) => void] {
  const draft = useFormStackStore((s) => s.entries.find((e) => e.id === id)?.draft ?? EMPTY);
  const set = useCallback(
    (patch: Draft) => {
      const current = useFormStackStore.getState().entries.find((e) => e.id === id)?.draft ?? EMPTY;
      useFormStackStore.getState().setDraft(id, { ...current, ...patch });
    },
    [id],
  );
  return [draft, set];
}
