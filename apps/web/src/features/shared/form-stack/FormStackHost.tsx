import { useLocation, useRouter } from '@tanstack/react-router';
import { useEffect, useRef, useState } from 'react';
import { t } from '../../../i18n/t';
import {
  focusSelectorAfterClose,
  takeLastClosed,
  useFormStackStore,
} from '../../../state/form-stack';
import type { StackEntry } from '../../../state/form-stack';
import { activeHousehold, useSessionStore } from '../../../state/session';
import { Button, Dialog } from '../../../ui';
import './builtin-kinds';
import { kindBody } from './kinds';
import { focusLost, focusScreen } from './opener';
import { StackSheet } from './StackSheet';

/** What the host renders: a level still in the store, or one that left and is on its way out. */
interface Level {
  entry: StackEntry;
  open: boolean;
}

/**
 * The levels to render after the store changed: each keeps its place in the DOM (moving a dialog
 * would drop it from the top layer), a level that left stays closed with its last props until
 * its exit ends, and a new one is appended.
 */
function mergeLevels(levels: Level[], entries: StackEntry[]): Level[] {
  const byId = new Map(entries.map((e) => [e.id, e]));
  const kept = levels
    .map((l): Level => {
      const live = byId.get(l.entry.id);
      return live ? { entry: live, open: true } : { entry: l.entry, open: false };
    })
    // A kind nobody registered renders nothing, so nothing would report its exit.
    .filter((l) => l.open || kindBody(l.entry.kind));
  const have = new Set(kept.map((l) => l.entry.id));
  return [
    ...kept,
    ...entries.filter((e) => !have.has(e.id)).map((entry) => ({ entry, open: true })),
  ];
}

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
  const [prevEntries, setPrevEntries] = useState(entries);
  const [levels, setLevels] = useState<Level[]>(() => mergeLevels([], entries));
  if (prevEntries !== entries) {
    setPrevEntries(entries);
    setLevels((l) => mergeLevels(l, entries));
  }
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
    // A hidden neighbour pane of the profile may hold an inert copy: skip it (R-SW-11).
    const target = selector
      ? (Array.from(document.querySelectorAll<HTMLElement>(selector)).find(
          (el) => el.closest('[inert]') === null,
        ) ?? null)
      : null;
    const lost = focusLost();
    if (target && (closed.returnTo || lost)) target.focus();
    // The opener is gone (swapped, or never had focus): the heading, never body (review S2 F8).
    else if (!closed.returnTo && lost) focusScreen();
  }, [entries]);

  const asking = entries.find((e) => e.id === discarding);
  // The discard dialog stays mounted once it has asked, and keeps its last question while it leaves.
  const [lastAsking, setLastAsking] = useState(asking);
  if (asking && asking !== lastAsking) setLastAsking(asking);
  const asked = asking ?? lastAsking;
  // "Keep editing" is the default focus of the discard dialog.
  useEffect(() => {
    if (asking) document.querySelector<HTMLElement>('dialog.modal [data-keep-editing]')?.focus();
  }, [asking]);
  return (
    <>
      {levels.map(({ entry, open }) => (
        <StackSheet
          key={entry.id}
          entry={entry}
          open={open}
          onExited={() =>
            setLevels((l) => l.filter((level) => level.entry.id !== entry.id || level.open))
          }
        />
      ))}
      {asked ? (
        <Dialog
          open={asking !== undefined}
          title={
            asked.mode === 'add'
              ? t('stack.discardNew', { thing: t(`stack.thing.${asked.kind}`) })
              : t('stack.discardChanges')
          }
          onClose={() => useFormStackStore.getState().keepEditing()}
        >
          <div className="acts">
            <Button
              variant="danger"
              onClick={() => useFormStackStore.getState().close(asked.id, 'ui')}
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
