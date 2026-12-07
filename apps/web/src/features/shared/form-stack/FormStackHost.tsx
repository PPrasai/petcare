import { useLocation, useRouter } from '@tanstack/react-router';
import { useEffect, useRef } from 'react';
import { t } from '../../../i18n/t';
import {
  focusSelectorAfterClose,
  takeLastClosed,
  useFormStackStore,
} from '../../../state/form-stack';
import { activeHousehold, useSessionStore } from '../../../state/session';
import { Button, Dialog } from '../../../ui';
import './builtin-kinds';
import { kindBody } from './kinds';
import { focusScreen } from './opener';
import { StackSheet } from './StackSheet';

/**
 * Mounts the form stack beside the shell (SPEC-petcare-004 5.7.5): wires the router's history into
 * the store, reconciles Back, scopes storage to the signed-in user and household, and renders one
 * `StackSheet` per entry. The URL never changes; each level adds one same-URL history entry.
 */
export function FormStackHost() {
  const router = useRouter();
  const entries = useFormStackStore((s) => s.entries);
  const discarding = useFormStackStore((s) => s.discarding);
  const status = useSessionStore((s) => s.status);
  const demo = useSessionStore((s) => s.demo);
  const userId = useSessionStore((s) => s.user?.id ?? null);
  const householdId = useSessionStore((s) => activeHousehold(s)?.id ?? null);
  const here = useLocation({ select: (l) => `${l.pathname}${l.searchStr}` });

  // History is injected: the store never imports the router.
  useEffect(() => {
    useFormStackStore.getState().configure({
      // The router batches history writes made in one tick into a single entry that keeps only the
      // last state; Resume pushes one per level, so each is flushed to be its own entry (DEF-042).
      push: (id) => {
        router.history.push(router.state.location.href, { formStack: id });
        router.history.flush?.();
      },
      back: () => router.history.back(),
      getPath: () => `${router.state.location.pathname}${router.state.location.searchStr}`,
    });
  }, [router]);

  // Sign-in, sign-out and a household switch change what may be stored and clear the stack.
  useEffect(() => {
    useFormStackStore
      .getState()
      .setScope(
        status === 'signedIn'
          ? { userId: userId ?? 'demo', householdId: householdId ?? 'demo', demo }
          : null,
      );
  }, [status, demo, userId, householdId]);

  // Back: a popstate the stack did not cause is the user's Back.
  useEffect(() => {
    const onPop = () => {
      const state = window.history.state as { formStack?: unknown } | null;
      useFormStackStore
        .getState()
        .onPop(typeof state?.formStack === 'string' ? state.formStack : null);
    };
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);

  // A route change empties the stack without touching history.
  const lastHere = useRef(here);
  useEffect(() => {
    if (lastHere.current === here) return;
    lastHere.current = here;
    const { entries: open, path, clear } = useFormStackStore.getState();
    if (open.length > 0 && path !== here) clear();
  }, [here]);

  // Keep a dirty stack on the device when the page is hidden or closed.
  useEffect(() => {
    const flush = () => useFormStackStore.getState().flush();
    const hidden = () => document.visibilityState === 'hidden' && flush();
    document.addEventListener('visibilitychange', hidden);
    window.addEventListener('pagehide', flush);
    return () => {
      document.removeEventListener('visibilitychange', hidden);
      window.removeEventListener('pagehide', flush);
    };
  }, []);

  // A kind nobody registered renders nothing, and the stack is cleared.
  const unknown = entries.some((e) => !kindBody(e.kind));
  useEffect(() => {
    if (unknown) useFormStackStore.getState().clear();
  }, [unknown]);

  // Focus after a level closed (UQ-10): a child's parent trigger, a root's swapped opener.
  useEffect(() => {
    const closed = takeLastClosed();
    if (!closed) return;
    const selector = focusSelectorAfterClose(closed);
    const target = selector ? document.querySelector<HTMLElement>(selector) : null;
    const lost = document.activeElement === document.body || !document.activeElement;
    if (target && (closed.returnTo || lost)) target.focus();
    // The opener is gone (swapped, or never had focus): the heading, never body (review S2 F8).
    else if (!closed.returnTo && lost) focusScreen();
  }, [entries]);

  const asking = entries.find((e) => e.id === discarding);
  // "Keep editing" is the default focus of the discard dialog.
  useEffect(() => {
    if (asking) document.querySelector<HTMLElement>('dialog.modal [data-keep-editing]')?.focus();
  }, [asking]);
  return (
    <>
      {entries.map((entry) => (
        <StackSheet key={entry.id} entry={entry} />
      ))}
      {asking ? (
        <Dialog
          open
          title={
            asking.mode === 'add'
              ? t('stack.discardNew', { thing: t(`stack.thing.${asking.kind}`) })
              : t('stack.discardChanges')
          }
          onClose={() => useFormStackStore.getState().keepEditing()}
        >
          <div className="acts">
            <Button
              variant="danger"
              onClick={() => useFormStackStore.getState().close(asking.id, 'ui')}
            >
              {t('stack.discard')}
            </Button>
            <Button
              variant="secondary"
              data-keep-editing
              onClick={() => useFormStackStore.getState().keepEditing()}
            >
              {t('stack.keepEditing')}
            </Button>
          </div>
        </Dialog>
      ) : null}
    </>
  );
}
