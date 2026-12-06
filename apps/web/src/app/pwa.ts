import { Workbox } from 'workbox-window';
import { useUpdateStore } from '../state/update-store';

const HOUR_MS = 60 * 60_000;
/**
 * After Reload is tapped, how long the worker has to take over. Then the tab reloads anyway: a tap
 * always ends in a reload (DEF-017).
 */
const TAKEOVER_MS = 5000;

let registered = false;
/** Set by `applyUpdate`: only the tab whose Reload was tapped reloads when the worker takes over. */
let applying = false;
let applyTimer: ReturnType<typeof setTimeout> | undefined;

/**
 * The worker that is installed and waiting, read from the browser each time.
 *
 * DEF-017: in WebKit, while a new worker waits, `register()` (so `workbox.register()`) can stay
 * pending. `workbox-window` then never reports the waiting worker, never sets its registration and
 * never listens for the takeover, so Reload only reloaded and the old version stayed.
 * `getRegistration()` and `controllerchange` do not depend on it.
 */
async function waitingWorker(): Promise<ServiceWorker | null> {
  try {
    return (await navigator.serviceWorker.getRegistration())?.waiting ?? null;
  } catch {
    return null;
  }
}

/** Shows the banner when a worker is waiting. */
async function offerIfWaiting(): Promise<void> {
  if (await waitingWorker()) useUpdateStore.getState().setUpdateReady(true);
}

/**
 * Registers the service worker (production builds only) and offers updates (SPEC-petcare-003 5.7.6).
 * With `registerType: 'prompt'` a new worker waits until the user taps Reload; nothing reloads by
 * itself, so nothing typed is lost.
 */
export function registerServiceWorker(): void {
  if (!import.meta.env.PROD || !('serviceWorker' in navigator)) return;
  const wb = new Workbox('/sw.js');
  registered = true;
  useUpdateStore.getState().setApply(() => void applyUpdate());
  // A takeover is an update only when another worker controlled the page before; the first worker
  // of a new install takes over too (`clientsClaim`).
  const hadController = navigator.serviceWorker.controller !== null;
  // A worker that installs while the page is open (Chromium also reports one that was already
  // waiting, `wasWaitingBeforeRegister`).
  wb.addEventListener('waiting', () => {
    useUpdateStore.getState().setUpdateReady(true);
  });
  // Under `clientsClaim` this fires in every open tab when the new worker takes over.
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (applying) {
      applying = false;
      clearTimeout(applyTimer);
      location.reload();
    } else if (hadController) {
      // Another tab activated the new version: this page still runs the old code.
      useUpdateStore.getState().setUpdateReady(true);
    }
  });
  wb.register().catch(() => undefined);
  // Not chained to register() or update(), which can stay pending in WebKit (DEF-017).
  void offerIfWaiting();
  const check = () => {
    void wb.update().catch(() => undefined);
    void offerIfWaiting();
  };
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') check();
  });
  setInterval(check, HOUR_MS);
}

/**
 * Activates the waiting worker and reloads this tab once it controls the page, or after
 * TAKEOVER_MS if it has not by then. With no worker waiting (another tab already activated it), it
 * simply reloads.
 */
export async function applyUpdate(): Promise<void> {
  const worker = registered ? await waitingWorker() : null;
  if (!worker) {
    location.reload();
    return;
  }
  applying = true;
  // What `workbox.messageSkipWaiting()` sends; the generated worker then calls skipWaiting().
  worker.postMessage({ type: 'SKIP_WAITING' });
  clearTimeout(applyTimer);
  applyTimer = setTimeout(() => {
    if (!applying) return;
    applying = false;
    location.reload();
  }, TAKEOVER_MS);
}
