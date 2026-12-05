import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';

// QA-61 (b), SPEC-petcare-003 5.9.3 P1-3.1: the push worker tells the open windows and never navigates.
type Handler = (event: unknown) => void;

interface FakeWindow {
  postMessage: ReturnType<typeof vi.fn>;
  focus: ReturnType<typeof vi.fn>;
  navigate: ReturnType<typeof vi.fn>;
}

const source = readFileSync(resolve(__dirname, '../../public/push-sw.js'), 'utf8');

let handlers: Record<string, Handler>;
let windows: FakeWindow[];
let matchAll: ReturnType<typeof vi.fn>;
let openWindow: ReturnType<typeof vi.fn>;
let showNotification: ReturnType<typeof vi.fn>;

const win = (): FakeWindow => ({
  postMessage: vi.fn(),
  focus: vi.fn().mockResolvedValue(undefined),
  navigate: vi.fn().mockResolvedValue(undefined),
});

beforeEach(() => {
  handlers = {};
  windows = [];
  matchAll = vi.fn(() => Promise.resolve(windows));
  openWindow = vi.fn().mockResolvedValue(undefined);
  showNotification = vi.fn().mockResolvedValue(undefined);
  const self = {
    addEventListener: (type: string, fn: Handler) => {
      handlers[type] = fn;
    },
    clients: { matchAll, openWindow },
    registration: { showNotification },
  };
  new Function('self', source)(self);
});

/** Runs a handler and returns what it passed to `event.waitUntil`, awaited. */
async function fire(type: string, event: Record<string, unknown>) {
  let pending: Promise<unknown> = Promise.resolve();
  (handlers[type] as Handler)({ ...event, waitUntil: (p: Promise<unknown>) => (pending = p) });
  await pending;
}

const pushEvent = (data: unknown) => ({ data: { json: () => data } });
const payload = {
  title: 'Tag opened',
  body: 'Momo',
  tag: 'emergency-scan-p1',
  url: '/emergency?pet=p1',
};

describe('push', () => {
  it('shows the notification and posts petcare:push to every window', async () => {
    windows = [win(), win()];
    await fire('push', pushEvent(payload));
    expect(showNotification).toHaveBeenCalledWith(
      'Tag opened',
      expect.objectContaining({ tag: 'emergency-scan-p1', data: { url: '/emergency?pet=p1' } }),
    );
    expect(matchAll).toHaveBeenCalledWith({ type: 'window', includeUncontrolled: true });
    for (const w of windows) {
      expect(w.postMessage).toHaveBeenCalledWith({
        type: 'petcare:push',
        tag: 'emergency-scan-p1',
        url: '/emergency?pet=p1',
      });
    }
  });

  it('still shows the notification with no window open, and defaults tag and url', async () => {
    await fire('push', pushEvent({ title: 'Hi' }));
    expect(showNotification).toHaveBeenCalledTimes(1);
    windows = [win()];
    await fire('push', pushEvent({}));
    expect((windows[0] as FakeWindow).postMessage).toHaveBeenCalledWith({
      type: 'petcare:push',
      tag: '',
      url: '/',
    });
  });
});

describe('notificationclick', () => {
  const click = (url: string, tag = '') => ({
    notification: { close: vi.fn(), tag, data: { url } },
  });

  it('with a window: focuses it, posts petcare:open and never navigates', async () => {
    windows = [win()];
    await fire('notificationclick', click('/emergency?pet=p1', 'emergency-scan-p1'));
    const w = windows[0] as FakeWindow;
    expect(w.focus).toHaveBeenCalledTimes(1);
    expect(w.postMessage).toHaveBeenCalledWith({
      type: 'petcare:open',
      tag: 'emergency-scan-p1',
      url: '/emergency?pet=p1',
    });
    expect(w.navigate).not.toHaveBeenCalled();
    expect(openWindow).not.toHaveBeenCalled();
  });

  it('closes the notification once and focuses and posts to the first window only', async () => {
    windows = [win(), win()];
    const event = click('/emergency?pet=p1', 'emergency-scan-p1');
    await fire('notificationclick', event);
    expect(event.notification.close).toHaveBeenCalledTimes(1);
    const [first, second] = windows as [FakeWindow, FakeWindow];
    expect(first.focus).toHaveBeenCalledTimes(1);
    expect(first.postMessage).toHaveBeenCalledTimes(1);
    expect(second.focus).not.toHaveBeenCalled();
    expect(second.postMessage).not.toHaveBeenCalled();
    expect(openWindow).not.toHaveBeenCalled();
  });

  it('still posts petcare:open when focus() rejects', async () => {
    const w = win();
    w.focus = vi.fn().mockRejectedValue(new Error('closed'));
    windows = [w];
    await fire('notificationclick', click('/emergency?pet=p1', 'emergency-scan-p1'));
    expect(w.postMessage).toHaveBeenCalledWith({
      type: 'petcare:open',
      tag: 'emergency-scan-p1',
      url: '/emergency?pet=p1',
    });
  });

  it('with no window: opens one at the url', async () => {
    await fire('notificationclick', click('/emergency?pet=p1'));
    expect(openWindow).toHaveBeenCalledWith('/emergency?pet=p1');
  });
});
