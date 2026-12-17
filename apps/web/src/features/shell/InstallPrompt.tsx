import { useLocation } from '@tanstack/react-router';
import { useEffect, useId, useState } from 'react';
import type { ReactNode } from 'react';
import { t } from '../../i18n/t';
import { useFormStackStore } from '../../state/form-stack';
import { useInstallStore } from '../../state/install-store';
import { useUpdateStore } from '../../state/update-store';
import { Button } from '../../ui';
import { focusScreen } from '../shared/form-stack/opener';
import { InstallHowTo } from './InstallHowTo';

// One notice at a time (Q-C): once the update banner or the unsaved-form notice has shown in this
// page load, the invitation stays hidden for the rest of the load. A page load resets the module.
let otherNoticeSeen = false;

/** For tests: a new page load starts with a clean latch. */
export function resetInstallNoticeLatch(): void {
  otherNoticeSeen = false;
}

/**
 * Records one opening when the shell mounts (Q-A) and, on Home, shows the install invitation while
 * the rule says it is due (INC-petcare-003 Q-B, Q-C, Q-G). It does not move focus when it appears.
 */
export function InstallPrompt(): ReactNode {
  const { pathname } = useLocation();
  const due = useInstallStore((s) => s.due);
  const updateReady = useUpdateStore((s) => s.updateReady);
  const resumeShowing = useFormStackStore((s) => s.pending !== null && s.entries.length === 0);
  const [howTo, setHowTo] = useState(false);
  const titleId = useId();

  useEffect(() => {
    useInstallStore.getState().recordOpen();
  }, []);

  // Another notice showing now hides the invitation; once one has shown, it stays hidden for the
  // rest of the load (the latch is set after the render, as rendering must not write module state).
  const otherNow = updateReady || resumeShowing;
  useEffect(() => {
    if (otherNow) otherNoticeSeen = true;
  }, [otherNow]);

  const answer = (event: 'notNow' | 'dismissed' | 'never' | 'installed') => {
    useInstallStore.getState().answer(event);
    focusScreen();
  };

  const install = async () => {
    // The store records the browser dialog's outcome itself (accepted: installed; dismissed: Not now).
    const result = await useInstallStore.getState().promptInstall();
    if (result === 'none') setHowTo(true);
    else focusScreen();
  };

  const show = pathname === '/' && due && !otherNow && !otherNoticeSeen;
  return (
    <>
      {show ? (
        <section className="banner install" aria-labelledby={titleId}>
          <div>
            <h2 id={titleId}>{t('install.title')}</h2>
            <p>{t('install.body')}</p>
          </div>
          <div className="acts">
            <Button onClick={() => void install()}>{t('install.install')}</Button>
            <Button variant="secondary" onClick={() => answer('notNow')}>
              {t('install.notNow')}
            </Button>
            <Button variant="secondary" onClick={() => answer('never')}>
              {t('install.never')}
            </Button>
          </div>
        </section>
      ) : null}
      <InstallHowTo open={howTo} onClose={() => setHowTo(false)} />
    </>
  );
}
