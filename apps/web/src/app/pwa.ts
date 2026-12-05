import { Workbox } from 'workbox-window';
import { useUpdateStore } from '../state/update-store';

const HOUR_MS = 60 * 60_000;
/** After Reload is tapped, how long the worker has to take over before this tab stops waiting for it. */
const TAKEOVER_MS = 5000;

let workbox: Workbox | null = null;
/** A new worker is installed and waiting to take over (cleared once any tab activates it). */
let waiting = false;
/** Set by `applyUpdate`: only the tab whose Reload was tapped reloads when the worker takes over. */
let applying = false;
let applyTimer: ReturnType<typeof setTimeout> | undefined;
let registration: ServiceWorkerRegistration | undefined;

/**
 * Registers the service worker (production builds only) and offers updates (SPEC-petcare-003 5.7.6).
 * With `registerType: 'prompt'` a new worker waits until the user taps Reload; nothing reloads by
 * itself, so nothing typed is lost.
 */
export function registerServiceWorker(): void {
  if (!import.meta.env.PROD || !('serviceWorker' in navigator)) return;
  const wb = new Workbox('/sw.js');
  workbox = wb;
  useUpdateStore.getState().setApply(applyUpdate);
  // Also fires for a worker that was already waiting before this page registered
  // (`wasWaitingBeforeRegister`).
  wb.addEventListener('waiting', () => {
    waiting = true;
    useUpdateStore.getState().setUpdateReady(true);
  });
  // Under `clientsClaim` this fires in every open tab when the new worker takes over.
  wb.addEventListener('controlling', (event) => {
    waiting = false;
    if (applying) {
      applying = false;
      clearTimeout(applyTimer);
      location.reload();
    } else if (event.isUpdate) {
      // Another tab activated the new version: this page still runs the old code.
      useUpdateStore.getState().setUpdateReady(true);
    }
  });
  wb.register()
    .then((r) => {
      registration = r;
    })
    .catch(() => undefined);
  const check = () => void wb.update().catch(() => undefined);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') check();
  });
  setInterval(check, HOUR_MS);
}

/** Activates the waiting worker and reloads this tab once it controls the page. */
export function applyUpdate(): void {
  // `messageSkipWaiting` does nothing without a real waiting worker, so look before arming `applying`.
  if (!workbox || !waiting || !registration?.waiting) {
    location.reload();
    return;
  }
  applying = true;
  workbox.messageSkipWaiting();
  // If the worker never takes over (it went redundant), a later takeover caused by another tab
  // must not reload this tab without a tap.
  clearTimeout(applyTimer);
  applyTimer = setTimeout(() => {
    applying = false;
  }, TAKEOVER_MS);
}
