import { Workbox } from 'workbox-window';
import { useUpdateStore } from '../state/update-store';
import { flushTelemetry, recordEvent } from './telemetry';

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
/** When Reload was tapped (epoch ms), for `pwa.update.takeover`. */
let applyStartedAt = 0;
/** How long a reload waits for the diagnostic spans to be sent. Inside the TAKEOVER_MS budget. */
const FLUSH_CAP_MS = 1000;

type OfferedBy = 'waiting_event' | 'get_registration' | 'controllerchange_other_tab';

/**
 * Records a diagnostic span (always exported, see telemetry.ts). Attributes are the worker's
 * lifecycle state and script path, the user agent and the display mode: nothing about the user.
 */
function diag(
  name: string,
  attributes: Record<string, string | number | boolean> = {},
  worker?: ServiceWorker | null,
  startTime?: number,
): void {
  try {
    const standalone =
      (typeof matchMedia === 'function' && matchMedia('(display-mode: standalone)').matches) ||
      (navigator as { standalone?: boolean }).standalone === true;
    let script = '';
    if (worker?.scriptURL) {
      try {
        script = new URL(worker.scriptURL).pathname;
      } catch {
        script = 'invalid';
      }
    }
    recordEvent(
      name,
      {
        ...attributes,
        ...(worker ? { worker_state: worker.state ?? 'unknown', worker_script: script } : {}),
        user_agent: navigator.userAgent ?? '',
        standalone,
      },
      startTime,
    );
  } catch {
    // Diagnostics never get in the way of an update.
  }
}

/** Sends the diagnostic spans (for at most FLUSH_CAP_MS), then reloads. */
function reloadAfterFlush(): void {
  const go = () => location.reload();
  void flushTelemetry(FLUSH_CAP_MS).then(go, go);
}

/** Shows the banner, recording once how the new version was found. */
function offer(how: OfferedBy, worker?: ServiceWorker | null): void {
  const store = useUpdateStore.getState();
  if (!store.updateReady) diag('pwa.update.offered', { found_by: how }, worker);
  store.setUpdateReady(true);
}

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
  const worker = await waitingWorker();
  if (worker) offer('get_registration', worker);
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
    offer('waiting_event');
  });
  // Under `clientsClaim` this fires in every open tab when the new worker takes over.
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (applying) {
      applying = false;
      clearTimeout(applyTimer);
      diag(
        'pwa.update.takeover',
        { takeover_ms: Date.now() - applyStartedAt },
        null,
        applyStartedAt,
      );
      reloadAfterFlush();
    } else if (hadController) {
      // Another tab activated the new version: this page still runs the old code.
      offer('controllerchange_other_tab');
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
  diag('pwa.update.apply', { waiting_found: worker !== null }, worker);
  if (!worker) {
    reloadAfterFlush();
    return;
  }
  applying = true;
  applyStartedAt = Date.now();
  // What `workbox.messageSkipWaiting()` sends; the generated worker then calls skipWaiting().
  worker.postMessage({ type: 'SKIP_WAITING' });
  clearTimeout(applyTimer);
  applyTimer = setTimeout(() => {
    if (!applying) return;
    applying = false;
    diag('pwa.update.timeout', { timeout_ms: TAKEOVER_MS }, worker);
    reloadAfterFlush();
  }, TAKEOVER_MS);
}
