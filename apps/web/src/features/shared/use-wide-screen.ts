import { useSyncExternalStore } from 'react';
import { beginTierChange, freezable, onTierRelease } from './tier-freeze';

/** The breakpoint where the phone layout becomes the desktop layout (AS-petcare-002 3.1). */
export const WIDE_QUERY = '(min-width: 860px)';

const subscribe = (notify: () => void) => {
  const query = window.matchMedia(WIDE_QUERY);
  const changed = () => {
    beginTierChange();
    notify();
  };
  query.addEventListener('change', changed);
  const release = onTierRelease(notify);
  return () => {
    query.removeEventListener('change', changed);
    release();
  };
};

const read = freezable(() => window.matchMedia(WIDE_QUERY).matches);

/**
 * True from 860 px up. Used where only one of two layouts may exist in the page at a time. It keeps
 * its value while a dialog is open (`tier-freeze.ts`).
 */
export function useWideScreen(): boolean {
  return useSyncExternalStore(subscribe, read, () => false);
}
