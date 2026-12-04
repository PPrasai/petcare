import { Workbox } from 'workbox-window';
import { useUpdateStore } from '../state/update-store';

const HOUR_MS = 60 * 60_000;

let workbox: Workbox | null = null;
/** A new worker is installed and waiting to take over (cleared once any tab activates it). */
let waiting = false;
/** Set by `applyUpdate`: only the tab whose Reload was tapped reloads when the worker takes over. */
let applying = false;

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
      location.reload();
    } else if (event.isUpdate) {
      // Another tab activated the new version: this page still runs the old code.
      useUpdateStore.getState().setUpdateReady(true);
    }
  });
  void wb.register();
  const check = () => void wb.update().catch(() => undefined);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') check();
  });
  setInterval(check, HOUR_MS);
}

/** Activates the waiting worker and reloads this tab once it controls the page. */
export function applyUpdate(): void {
  if (!workbox || !waiting) {
    location.reload();
    return;
  }
  applying = true;
  workbox.messageSkipWaiting();
}
