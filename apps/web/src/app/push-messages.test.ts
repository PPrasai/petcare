// @vitest-environment jsdom
import type { QueryClient } from '@tanstack/react-query';
import type { Mock } from 'vitest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { installPushMessages } from './push-messages';

// QA-61 (b), SPEC-petcare-003 5.9.3 P1-3.2: what the page does with the worker's messages.
let container: EventTarget & { startMessages: ReturnType<typeof vi.fn> };
let invalidateQueries: ReturnType<typeof vi.fn>;
let navigate: Mock<(options: { href: string }) => Promise<void>>;
let order: string[];

function send(data: unknown) {
  container.dispatchEvent(new MessageEvent('message', { data }));
}

beforeEach(() => {
  order = [];
  container = Object.assign(new EventTarget(), {
    startMessages: vi.fn(() => order.push('start')),
  });
  const add = container.addEventListener.bind(container);
  container.addEventListener = ((...args: Parameters<typeof add>) => {
    order.push('listen');
    add(...args);
  }) as typeof add;
  Object.defineProperty(navigator, 'serviceWorker', { value: container, configurable: true });
  invalidateQueries = vi.fn().mockResolvedValue(undefined);
  navigate = vi.fn<(options: { href: string }) => Promise<void>>().mockResolvedValue(undefined);
  installPushMessages({ invalidateQueries } as unknown as QueryClient, { navigate });
});

afterEach(() => {
  Reflect.deleteProperty(navigator, 'serviceWorker');
});

const keys = () =>
  invalidateQueries.mock.calls.map(([o]) => (o as { queryKey: string[] }).queryKey);

describe('petcare:push', () => {
  it('listens first, then starts the message queue', () => {
    expect(order).toEqual(['listen', 'start']);
  });

  it('with an emergency- tag invalidates the summary and activity prefixes', () => {
    send({ type: 'petcare:push', tag: 'emergency-scan-p1', url: '/emergency?pet=p1' });
    expect(keys()).toEqual([['emergency-summary'], ['emergency-activity']]);
    expect(navigate).not.toHaveBeenCalled();
  });

  it('with another tag invalidates nothing', () => {
    send({ type: 'petcare:push', tag: 'reminder:abc:0800', url: '/' });
    expect(invalidateQueries).not.toHaveBeenCalled();
  });

  it('ignores other messages and malformed data', () => {
    send({ type: 'other', tag: 'emergency-scan-p1' });
    send(null);
    send('emergency-');
    expect(invalidateQueries).not.toHaveBeenCalled();
    expect(navigate).not.toHaveBeenCalled();
  });
});

describe('petcare:open', () => {
  it('invalidates and navigates in-app', () => {
    send({ type: 'petcare:open', tag: 'emergency-reply-p1', url: '/emergency?pet=p1' });
    expect(keys()).toEqual([['emergency-summary'], ['emergency-activity']]);
    expect(navigate).toHaveBeenCalledWith({ href: '/emergency?pet=p1' });
  });

  it('navigates for a non-emergency tag too, without invalidating', () => {
    send({ type: 'petcare:open', tag: 'reminder:abc:0800', url: '/today' });
    expect(invalidateQueries).not.toHaveBeenCalled();
    expect(navigate).toHaveBeenCalledWith({ href: '/today' });
  });

  it('navigates to the path, query and hash of a same-origin url', () => {
    send({ type: 'petcare:open', tag: 'x', url: '/emergency?pet=p1#top' });
    expect(navigate).toHaveBeenCalledWith({ href: '/emergency?pet=p1#top' });
  });

  it.each([
    'https://evil.test/emergency',
    '//evil.test/x',
    '/' + String.fromCharCode(92) + 'evil.test',
    'javascript:alert(1)',
    '/\t/evil.test',
    '/\n/evil.test',
    '',
    5,
    undefined,
  ])('ignores the url %s', (url) => {
    send({ type: 'petcare:open', tag: 'emergency-scan-p1', url });
    expect(navigate).not.toHaveBeenCalled();
  });
});

describe('without a service worker container', () => {
  it('does nothing and does not throw', () => {
    Reflect.deleteProperty(navigator, 'serviceWorker');
    expect(() => installPushMessages({} as QueryClient, { navigate })).not.toThrow();
  });
});
