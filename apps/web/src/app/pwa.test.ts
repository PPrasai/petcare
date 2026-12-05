import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// QA-54 (b), SPEC-petcare-003 5.7.6: the update prompt, against a fake workbox-window.
type Listener = (event: Record<string, unknown>) => void;

class FakeWorkbox {
  static last: FakeWorkbox | undefined;
  /** What register() resolves to: a registration, with or without a waiting worker. */
  static registration: { waiting: object | null } = { waiting: {} };
  listeners = new Map<string, Listener[]>();
  register = vi.fn(async () => FakeWorkbox.registration);
  update = vi.fn(async () => undefined);
  messageSkipWaiting = vi.fn();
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

const reload = vi.fn();
let visibility = 'visible';
let documentListeners: Record<string, (() => void)[]> = {};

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

beforeEach(() => {
  FakeWorkbox.last = undefined;
  FakeWorkbox.registration = { waiting: {} };
  vi.useFakeTimers();
  vi.stubEnv('PROD', true);
  visibility = 'visible';
  reload.mockReset();
  documentListeners = {};
  vi.stubGlobal('navigator', { serviceWorker: {} });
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

  it('hands applyUpdate to the update store, which the banner calls', async () => {
    const { registerServiceWorker, applyUpdate, store } = await load();
    registerServiceWorker();
    expect(store.getState().apply).toBe(applyUpdate);
  });

  it('a waiting worker sets updateReady', async () => {
    const { registerServiceWorker, store } = await load();
    registerServiceWorker();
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
  it('posts skip-waiting, and reloads once on controlling in the tab that tapped', async () => {
    const { registerServiceWorker, applyUpdate } = await load();
    registerServiceWorker();
    const wb = FakeWorkbox.last;
    wb?.emit('waiting', { isUpdate: true });
    await vi.advanceTimersByTimeAsync(0);
    applyUpdate();
    expect(wb?.messageSkipWaiting).toHaveBeenCalledTimes(1);
    expect(reload).not.toHaveBeenCalled();
    wb?.emit('controlling', { isUpdate: true, isExternal: false });
    wb?.emit('controlling', { isUpdate: true, isExternal: false });
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('reloads at once, and arms nothing, when no worker is waiting any more', async () => {
    const { registerServiceWorker, applyUpdate } = await load();
    FakeWorkbox.registration = { waiting: null };
    registerServiceWorker();
    const wb = FakeWorkbox.last;
    wb?.emit('waiting', { isUpdate: true });
    await vi.advanceTimersByTimeAsync(0);
    applyUpdate();
    expect(wb?.messageSkipWaiting).not.toHaveBeenCalled();
    expect(reload).toHaveBeenCalledTimes(1);
    // A takeover caused by another tab later does not reload this tab again.
    wb?.emit('controlling', { isUpdate: true, isExternal: true });
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('if the worker never takes over after a tap, a later takeover by another tab does not reload', async () => {
    const { registerServiceWorker, applyUpdate, store } = await load();
    registerServiceWorker();
    const wb = FakeWorkbox.last;
    wb?.emit('waiting', { isUpdate: true });
    await vi.advanceTimersByTimeAsync(0);
    applyUpdate();
    expect(wb?.messageSkipWaiting).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(6000);
    wb?.emit('controlling', { isUpdate: true, isExternal: true });
    expect(reload).not.toHaveBeenCalled();
    expect(store.getState().updateReady).toBe(true);
  });

  it('controlling without a tap in this tab does not reload, and the banner shows', async () => {
    const { registerServiceWorker, store } = await load();
    registerServiceWorker();
    FakeWorkbox.last?.emit('controlling', { isUpdate: true, isExternal: true });
    expect(reload).not.toHaveBeenCalled();
    expect(store.getState().updateReady).toBe(true);
  });

  it('the first worker taking over a new install is not an update', async () => {
    const { registerServiceWorker, store } = await load();
    registerServiceWorker();
    FakeWorkbox.last?.emit('controlling', { isUpdate: false, isExternal: false });
    expect(reload).not.toHaveBeenCalled();
    expect(store.getState().updateReady).toBe(false);
  });

  it('in a tab whose worker was already activated by another tab, Reload simply reloads', async () => {
    const { registerServiceWorker, applyUpdate } = await load();
    registerServiceWorker();
    const wb = FakeWorkbox.last;
    wb?.emit('waiting', { isUpdate: true });
    wb?.emit('controlling', { isUpdate: true, isExternal: true });
    applyUpdate();
    expect(wb?.messageSkipWaiting).not.toHaveBeenCalled();
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('reloads at once when there is no registration (nothing to activate)', async () => {
    const { applyUpdate } = await load();
    applyUpdate();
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
