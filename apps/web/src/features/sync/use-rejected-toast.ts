import { useNavigate } from '@tanstack/react-router';
import { useEffect, useRef } from 'react';
import { t } from '../../i18n/t';
import { useConnectivityStore } from '../../state/connectivity';
import { useServices } from '../shared/services-context';
import { useToastStore } from '../shared/toast';

/**
 * One toast, "Couldn't save a change." with "See Sync", for each sync run that adds rows to the
 * server-rejected list (SPEC-petcare-003 5.9.6, UQ-19). Rows that existed at mount never toast.
 * No DOM of its own: call it once in the app shell.
 */
export function useRejectedToast(): void {
  const { sync } = useServices();
  const navigate = useNavigate();
  const syncing = useConnectivityStore((s) => s.syncing);
  const syncRef = useRef(sync);
  const navigateRef = useRef(navigate);
  // Before the effects below, so they always read the current service and navigate function.
  useEffect(() => {
    syncRef.current = sync;
    navigateRef.current = navigate;
  });
  /** The highest problem id seen so far; 0 is the empty set. */
  const mark = useRef(0);
  /** A sync run ended before the mount-time read resolved (R-PR1-28). */
  const runEnded = useRef(false);
  const wasSyncing = useRef(syncing);
  const mounted = useRef(true);
  /** Stops waiting for an Undo toast to close (P16-06). */
  const stopWaiting = useRef<(() => void) | null>(null);

  /** Shows the toast, or queues it behind a toast that offers Undo, which it must not replace. */
  const showRejected = useRef(() => {
    stopWaiting.current?.();
    stopWaiting.current = null;
    const show = () =>
      useToastStore.getState().show(t('sync.rejected'), {
        action: {
          label: t('sync.rejectedAction'),
          run: () => void navigateRef.current({ to: '/sync' }),
        },
      });
    if (useToastStore.getState().undo === null) {
      show();
      return;
    }
    const off = useToastStore.subscribe((state) => {
      if (state.undo !== null) return;
      off();
      stopWaiting.current = null;
      if (mounted.current) queueMicrotask(show);
    });
    stopWaiting.current = off;
  });

  useEffect(() => {
    mounted.current = true;
    syncRef.current
      .problems()
      .then((rows) => {
        // A run that ended meanwhile already compares against the empty set; keep it that way.
        if (!mounted.current || runEnded.current) return;
        mark.current = Math.max(mark.current, ...rows.map((r) => r.id));
      })
      .catch(() => undefined);
    return () => {
      mounted.current = false;
      stopWaiting.current?.();
    };
  }, []);

  useEffect(() => {
    const ended = wasSyncing.current && !syncing;
    wasSyncing.current = syncing;
    if (!ended) return;
    runEnded.current = true;
    syncRef.current
      .problems()
      .then((rows) => {
        if (!mounted.current) return;
        const highest = Math.max(0, ...rows.map((r) => r.id));
        if (highest <= mark.current) return;
        mark.current = highest;
        showRejected.current();
      })
      .catch(() => undefined);
  }, [syncing]);
}
