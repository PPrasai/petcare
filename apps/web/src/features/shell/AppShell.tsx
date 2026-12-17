import { Link, Outlet, useLocation } from '@tanstack/react-router';
import { Fragment } from 'react';
import type { ReactNode } from 'react';
import { t } from '../../i18n/t';
import { Icon } from '../../ui';
import { LogSheet } from '../log/LogSheet';
import { useLogSheet } from '../log/log-sheet';
import { useCan } from '../shared/permissions';
import { ResumeNotice } from '../shared/form-stack/ResumeNotice';
import { useEmergencySummaryPoll } from '../shared/pet-flags';
import { useDemo } from '../shared/demo';
import { useWideScreen } from '../shared/use-wide-screen';
import { SyncIndicator } from '../sync/SyncIndicator';
import { useRejectedToast } from '../sync/use-rejected-toast';
import { DemoBanner } from './DemoBanner';
import { InstallPrompt } from './InstallPrompt';
import { EMERGENCY, EXPENSES, HOME, MORE, isCurrent, openPetId } from './destinations';
import type { Destination } from './destinations';
import { Sidebar } from './Sidebar';
import { ToastHost } from './ToastHost';
import { UpdateBanner } from './UpdateBanner';
import { useSidebarState } from './use-sidebar-state';

/**
 * The frame around every signed-in page. A phone gets a bottom bar with a centre + that opens the
 * Log sheet; from 860 px a sidebar with the Log button (SPEC-petcare-004). Only one of the two is
 * ever in the page, so there is exactly one Log control per viewport (QA-27). `children` replaces
 * the routed page, which is how the not-found page sits inside the shell.
 */
export function AppShell({ children }: { children?: ReactNode }): ReactNode {
  const demo = useDemo();
  const wide = useWideScreen();
  const { pathname } = useLocation();
  const logSheet = useLogSheet();
  const canLog = useCan('create', 'measurement');
  const sidebar = useSidebarState();
  useEmergencySummaryPoll();
  useRejectedToast();

  const destinations = [HOME, EXPENSES, null, EMERGENCY, MORE];

  const link = (dest: Destination) => (
    <Link
      key={dest.to}
      to={dest.to}
      className="lnk"
      aria-current={isCurrent(dest, pathname) ? 'page' : undefined}
    >
      <Icon name={dest.icon} />
      <span>{t(dest.label)}</span>
    </Link>
  );

  const logButton = (
    <button
      type="button"
      data-testid="log-open"
      className="lnk log"
      aria-label={t('log.open')}
      onClick={() => {
        const petId = openPetId(pathname);
        logSheet.open(petId ? { petId } : {});
      }}
    >
      <Icon name="plus" />
    </button>
  );

  const chrome = (
    <div className="chrome">
      <div className="topbar">
        <span className="brand">
          <span className="logo">
            <Icon name="paw" />
          </span>
          {t('app.name')}
        </span>
        {demo ? null : <SyncIndicator />}
      </div>
      <nav className="nav" aria-label={t('nav.main')}>
        <div className="links">
          {destinations.map((dest) =>
            dest ? link(dest) : canLog ? <Fragment key="log">{logButton}</Fragment> : null,
          )}
        </div>
      </nav>
    </div>
  );

  // One tree at every width (SPEC-petcare-003 5.9.1): only the contents of slots A, B and C change,
  // so `main` and the page under it keep their state across 860 px. On a phone the order is skip,
  // slot A, shell, then the sheet and the toasts, as it always was.
  return (
    <div
      className="app"
      data-sidebar={wide ? (sidebar.collapsed ? 'collapsed' : 'expanded') : undefined}
    >
      <a href="#content" className="skip">
        {t('app.skipToContent')}
      </a>
      {!wide && demo ? <DemoBanner /> : null}
      <div className={`shell${!wide && pathname === '/pets/new' ? ' noNav' : ''}`}>
        {wide ? <Sidebar collapsed={sidebar.collapsed} onToggle={sidebar.toggle} /> : chrome}
        {wide && demo ? <DemoBanner /> : null}
        <main id="content" className="main">
          <UpdateBanner />
          <ResumeNotice />
          <InstallPrompt />
          {children ?? <Outlet />}
        </main>
      </div>
      <LogSheet />
      <ToastHost />
    </div>
  );
}
