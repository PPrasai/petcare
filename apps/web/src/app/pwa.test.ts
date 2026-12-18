import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// QA-54 (b), SPEC-petcare-003 5.7.6: the update prompt, against a fake workbox-window.
type Listener = (event: Record<string, unknown>) => void;

class FakeWorkbox {
  static last: FakeWorkbox | undefined;
  /** What register() resolves to: a registration, with or without a waiting worker. */
  static registration: { waiting: object | null } = { waiting: {} };
  listeners = new Map<string, Listener[]>();
  /** WebKit while a worker waits (DEF-017): register() never settles. */
  static hang = false;
  register = vi.fn(() =>
    FakeWorkbox.hang ? new Promise(() => undefined) : Promise.resolve(FakeWorkbox.registration),
  );
  update = vi.fn(async () => undefined);
  constructor(public url: string) {
    FakeWorkbox.last = this;
  }
  addEventListener(type: string, listener: Listener) {
    this.listeners.set(type, [...(this.listeners.get(type) ?? []), listener]);
  }
  emit(type: string, event: Record<string, unknown> = {}) {
    for (const listener of this.listeners.get(type) ?? []) listener(event);
  }
}
vi.mock('workbox-window', () => ({ Workbox: FakeWorkbox }));

// The diagnostic spans (ops/prod-logging): what pwa.ts records, and the flush before a reload.
const recorded = vi.fn();
const flush = vi.fn<(capMs?: number) => Promise<void>>(async () => undefined);
vi.mock('./telemetry', () => ({
  recordEvent: (...args: unknown[]) => recorded(...args),
  flushTelemetry: (capMs?: number) => flush(capMs),
}));
const names = () => recorded.mock.calls.map((call) => call[0]);
const attrs = (name: string) => recorded.mock.calls.find((call) => call[0] === name)?.[1];

const reload = vi.fn();
let visibility = 'visible';
let documentListeners: Record<string, (() => void)[]> = {};
/** What `navigator.serviceWorker.getRegistration()` reports: the browser's own view (DEF-017). */
let browserWaiting: { postMessage: ReturnType<typeof vi.fn> } | null = null;
/** `navigator.serviceWorker.controller` when the page registers: null on a first install. */
let controller: object | null = {};
let controllerListeners: (() => void)[] = [];
/** The browser's `controllerchange`: a new worker took over. */
const takeOver = () => {
  for (const listener of controllerListeners) listener();
};

async function load() {
  vi.resetModules();
  const pwa = await import('./pwa');
  const { useUpdateStore } = await import('../state/update-store');
  return { ...pwa, store: useUpdateStore };
}
const becomeVisible = () => {
  visibility = 'visible';
  for (const listener of documentListeners.visibilitychange ?? []) listener();
};
const settle = () => vi.advanceTimersByTimeAsync(0);

beforeEach(() => {
  FakeWorkbox.last = undefined;
  FakeWorkbox.registration = { waiting: {} };
  FakeWorkbox.hang = false;
  browserWaiting = null;
  controller = {};
  controllerListeners = [];
  vi.useFakeTimers();
  vi.stubEnv('PROD', true);
  visibility = 'visible';
  reload.mockReset();
  recorded.mockReset();
  flush.mockClear();
  documentListeners = {};
  vi.stubGlobal('navigator', {
    serviceWorker: {
      getRegistration: async () => ({ waiting: browserWaiting }),
      get controller() {
        return controller;
      },
      addEventListener: (type: string, listener: () => void) => {
        if (type === 'controllerchange') controllerListeners.push(listener);
      },
    },
  });
  vi.stubGlobal('location', { reload });
  vi.stubGlobal('document', {
    get visibilityState() {
      return visibility;
    },
    addEventListener: (type: string, listener: () => void) => {
      documentListeners[type] = [...(documentListeners[type] ?? []), listener];
    },
  });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe('registerServiceWorker', () => {
  it('registers /sw.js, and only in a production build', async () => {
    const { registerServiceWorker } = await load();
    vi.stubEnv('PROD', false);
    registerServiceWorker();
    expect(FakeWorkbox.last).toBeUndefined();
    vi.stubEnv('PROD', true);
    registerServiceWorker();
    expect(FakeWorkbox.last?.url).toBe('/sw.js');
    expect(FakeWorkbox.last?.register).toHaveBeenCalledTimes(1);
  });

  it('hands Reload to the update store, which the banner calls', async () => {
    const { registerServiceWorker, store } = await load();
    registerServiceWorker();
    browserWaiting = { postMessage: vi.fn() };
    store.getState().apply();
    await settle();
    expect(browserWaiting.postMessage).toHaveBeenCalledWith({ type: 'SKIP_WAITING' });
  });

  it('a waiting worker sets updateReady', async () => {
    const { registerServiceWorker, store } = await load();
    registerServiceWorker();
    await settle();
    expect(store.getState().updateReady).toBe(false);
    FakeWorkbox.last?.emit('waiting', { isUpdate: true });
    expect(store.getState().updateReady).toBe(true);
  });

  it('a worker that was already waiting before registering sets updateReady too', async () => {
    const { registerServiceWorker, store } = await load();
    registerServiceWorker();
    FakeWorkbox.last?.emit('waiting', { wasWaitingBeforeRegister: true });
    expect(store.getState().updateReady).toBe(true);
  });

  it('a worker the browser reports as waiting when the page opens shows the banner, with no waiting event and register() pending (DEF-017, WebKit)', async () => {
    const { registerServiceWorker, store } = await load();
    browserWaiting = { postMessage: vi.fn() };
    FakeWorkbox.hang = true;
    registerServiceWorker();
    await settle();
    expect(store.getState().updateReady).toBe(true);
  });

  it('after an update check, a waiting worker shows the banner, with no waiting event (DEF-017)', async () => {
    const { registerServiceWorker, store } = await load();
    registerServiceWorker();
    await settle();
    expect(store.getState().updateReady).toBe(false);
    browserWaiting = { postMessage: vi.fn() };
    becomeVisible();
    await settle();
    expect(store.getState().updateReady).toBe(true);
  });

  it('checks for a new worker when the page becomes visible, not when it hides, and hourly', async () => {
    const { registerServiceWorker } = await load();
    registerServiceWorker();
    const wb = FakeWorkbox.last;
    expect(wb?.update).not.toHaveBeenCalled();
    becomeVisible();
    expect(wb?.update).toHaveBeenCalledTimes(1);
    visibility = 'hidden';
    for (const listener of documentListeners.visibilitychange ?? []) listener();
    expect(wb?.update).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(59 * 60_000);
    expect(wb?.update).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(60_000);
    expect(wb?.update).toHaveBeenCalledTimes(2);
    vi.advanceTimersByTime(60 * 60_000);
    expect(wb?.update).toHaveBeenCalledTimes(3);
  });
});

describe('applyUpdate', () => {
  it('posts skip-waiting to the waiting worker, and reloads once on the takeover in the tab that tapped', async () => {
    const { registerServiceWorker, applyUpdate } = await load();
    registerServiceWorker();
    const wb = FakeWorkbox.last;
    browserWaiting = { postMessage: vi.fn() };
    wb?.emit('waiting', { isUpdate: true });
    await applyUpdate();
    expect(browserWaiting.postMessage).toHaveBeenCalledWith({ type: 'SKIP_WAITING' });
    expect(reload).not.toHaveBeenCalled();
    takeOver();
    takeOver();
    await settle();
    expect(reload).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(6000);
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('works when register() never settles and no waiting event comes (DEF-017, WebKit)', async () => {
    const { registerServiceWorker, applyUpdate, store } = await load();
    browserWaiting = { postMessage: vi.fn() };
    FakeWorkbox.hang = true;
    registerServiceWorker();
    await settle();
    expect(store.getState().updateReady).toBe(true);
    browserWaiting = { postMessage: vi.fn() };
    await applyUpdate();
    expect(browserWaiting.postMessage).toHaveBeenCalledWith({ type: 'SKIP_WAITING' });
    takeOver();
    await settle();
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('reloads at once, and arms nothing, when no worker is waiting any more', async () => {
    const { registerServiceWorker, applyUpdate } = await load();
    registerServiceWorker();
    const wb = FakeWorkbox.last;
    wb?.emit('waiting', { isUpdate: true });
    await applyUpdate();
    await settle();
    expect(reload).toHaveBeenCalledTimes(1);
    // A takeover caused by another tab later does not reload this tab again.
    takeOver();
    await vi.advanceTimersByTimeAsync(6000);
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('if the worker has not taken over 5 s after the tap, the tab reloads anyway, once (DEF-017)', async () => {
    const { registerServiceWorker, applyUpdate } = await load();
    registerServiceWorker();
    const wb = FakeWorkbox.last;
    browserWaiting = { postMessage: vi.fn() };
    wb?.emit('waiting', { isUpdate: true });
    await applyUpdate();
    await vi.advanceTimersByTimeAsync(4900);
    expect(reload).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(200);
    expect(reload).toHaveBeenCalledTimes(1);
    // A late takeover does not reload a second time.
    takeOver();
    await settle();
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('a takeover without a tap in this tab does not reload, and the banner shows', async () => {
    const { registerServiceWorker, store } = await load();
    registerServiceWorker();
    takeOver();
    expect(reload).not.toHaveBeenCalled();
    expect(store.getState().updateReady).toBe(true);
  });

  it('the first worker taking over a new install is not an update', async () => {
    const { registerServiceWorker, store } = await load();
    controller = null;
    registerServiceWorker();
    takeOver();
    expect(reload).not.toHaveBeenCalled();
    expect(store.getState().updateReady).toBe(false);
  });

  it('in a tab whose worker was already activated by another tab, Reload simply reloads', async () => {
    const { registerServiceWorker, applyUpdate } = await load();
    registerServiceWorker();
    const wb = FakeWorkbox.last;
    wb?.emit('waiting', { isUpdate: true });
    takeOver();
    browserWaiting = null;
    await applyUpdate();
    await settle();
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('reloads at once when the worker was never registered (nothing to activate)', async () => {
    const { applyUpdate } = await load();
    browserWaiting = { postMessage: vi.fn() };
    await applyUpdate();
    await settle();
    expect(browserWaiting.postMessage).not.toHaveBeenCalled();
    expect(reload).toHaveBeenCalledTimes(1);
  });
});

describe('diagnostic spans (ops/prod-logging)', () => {
  beforeEach(() => {
    vi.stubGlobal('navigator', {
      userAgent: 'TestUA/1.0',
      serviceWorker: {
        getRegistration: async () => ({ waiting: browserWaiting }),
        get controller() {
          return controller;
        },
        addEventListener: (type: string, listener: () => void) => {
          if (type === 'controllerchange') controllerListeners.push(listener);
        },
      },
    });
    vi.stubGlobal('matchMedia', () => ({ matches: true }));
  });
  const waitingWorker = () => ({
    postMessage: vi.fn(),
    state: 'installed',
    scriptURL: 'https://petcare.example/sw.js?secret=1',
  });

  it("reads the installed state from lib/platform: an iPad's navigator.standalone counts (IF-122)", async () => {
    vi.stubGlobal('navigator', {
      userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Safari/605.1.15',
      maxTouchPoints: 5,
      standalone: true,
      serviceWorker: {
        getRegistration: async () => ({ waiting: browserWaiting }),
        get controller() {
          return controller;
        },
        addEventListener: () => undefined,
      },
    });
    vi.stubGlobal('matchMedia', () => ({ matches: false }));
    const { registerServiceWorker } = await load();
    browserWaiting = waitingWorker();
    registerServiceWorker();
    await settle();
    FakeWorkbox.last?.emit('waiting', { isUpdate: true });
    expect(attrs('pwa.update.offered')?.standalone).toBe(true);
  });

  it('records pwa.update.offered once, with how it was found and only non-personal attributes', async () => {
    const { registerServiceWorker } = await load();
    browserWaiting = waitingWorker();
    registerServiceWorker();
    await settle();
    FakeWorkbox.last?.emit('waiting', { isUpdate: true });
    expect(names().filter((n) => n === 'pwa.update.offered')).toHaveLength(1);
    expect(attrs('pwa.update.offered')).toEqual({
      found_by: 'get_registration',
      worker_state: 'installed',
      worker_script: '/sw.js',
      user_agent: 'TestUA/1.0',
      standalone: true,
    });
  });

  it('names the waiting event and a controllerchange from another tab', async () => {
    const { registerServiceWorker } = await load();
    registerServiceWorker();
    await settle();
    FakeWorkbox.last?.emit('waiting', { isUpdate: true });
    expect(attrs('pwa.update.offered')).toMatchObject({ found_by: 'waiting_event' });
    recorded.mockReset();
    const second = await load();
    second.registerServiceWorker();
    takeOver();
    expect(attrs('pwa.update.offered')).toMatchObject({ found_by: 'controllerchange_other_tab' });
  });

  it('records apply with waiting_found, and the takeover time, flushing (at most 1 s) before the reload', async () => {
    const { registerServiceWorker, applyUpdate } = await load();
    registerServiceWorker();
    browserWaiting = waitingWorker();
    await applyUpdate();
    expect(attrs('pwa.update.apply')).toMatchObject({ waiting_found: true });
    await vi.advanceTimersByTimeAsync(800);
    takeOver();
    await settle();
    expect(attrs('pwa.update.takeover')).toMatchObject({ takeover_ms: 800 });
    expect(flush).toHaveBeenCalledWith(1000);
    expect(reload).toHaveBeenCalledTimes(1);
    expect(names()).not.toContain('pwa.update.timeout');
  });

  it('records apply with waiting_found false when nothing waits', async () => {
    const { registerServiceWorker, applyUpdate } = await load();
    registerServiceWorker();
    browserWaiting = null;
    await applyUpdate();
    await settle();
    expect(attrs('pwa.update.apply')).toMatchObject({ waiting_found: false });
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('records pwa.update.timeout when the 5 s fallback fires, then reloads', async () => {
    const { registerServiceWorker, applyUpdate } = await load();
    registerServiceWorker();
    browserWaiting = waitingWorker();
    await applyUpdate();
    await vi.advanceTimersByTimeAsync(5100);
    expect(attrs('pwa.update.timeout')).toMatchObject({ worker_state: 'installed' });
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('a diagnostics failure never stops the reload', async () => {
    const { registerServiceWorker, applyUpdate } = await load();
    registerServiceWorker();
    browserWaiting = null;
    recorded.mockImplementation(() => {
      throw new Error('boom');
    });
    flush.mockRejectedValueOnce(new Error('flush failed'));
    await applyUpdate();
    await settle();
    expect(reload).toHaveBeenCalledTimes(1);
  });
});

describe('build configuration', () => {
  it('vite.config.ts uses registerType prompt', () => {
    const config = readFileSync(new URL('../../vite.config.ts', import.meta.url), 'utf8');
    expect(config).toContain("registerType: 'prompt'");
    expect(config).not.toContain("registerType: 'autoUpdate'");
  });
});
