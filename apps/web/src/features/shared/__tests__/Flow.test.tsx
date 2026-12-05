// @vitest-environment jsdom
import { act, cleanup, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Flow } from '../Flow';
import type { FlowPlan } from '../Flow';

// P1-1.3 and P1-1.6 (unit), SPEC-petcare-003 5.9.1: Flow follows #content, whether or not
// data-sidebar is set, and re-reads on a data-sidebar change; it freezes while a dialog is open.
const PLAN: FlowPlan = {
  wide: [
    [1, 'a'],
    [1, 'b'],
    [1, 'c'],
  ],
  mid: [
    [1, 'a', 'c'],
    [1, 'b'],
  ],
};

let wide = true;
let contentWidth = 700;
const mediaListeners = new Set<() => void>();
const observed: Element[] = [];
let resizeCallbacks: Array<() => void> = [];

class FakeResizeObserver {
  private readonly cb: () => void;
  constructor(cb: () => void) {
    this.cb = cb;
    resizeCallbacks.push(cb);
  }
  observe(el: Element) {
    observed.push(el);
  }
  unobserve() {}
  disconnect() {
    resizeCallbacks = resizeCallbacks.filter((c) => c !== this.cb);
  }
}

function setup() {
  document.body.innerHTML =
    '<div class="app" id="app"><main id="content" class="main"><div id="root"></div></main></div>';
  const content = document.getElementById('content') as HTMLElement;
  Object.defineProperty(content, 'clientWidth', { get: () => contentWidth, configurable: true });
  return {
    app: document.getElementById('app') as HTMLElement,
    root: document.getElementById('root') as HTMLElement,
  };
}

const panels = { a: <p key="a">A</p>, b: <p key="b">B</p>, c: <p key="c">C</p> };
const flow = (
  <Flow layout="x" panels={panels} plan={PLAN}>
    <p>flat</p>
  </Flow>
);
const columns = (root: HTMLElement) => root.querySelectorAll('.col').length;

beforeEach(() => {
  wide = true;
  contentWidth = 700;
  mediaListeners.clear();
  observed.length = 0;
  resizeCallbacks = [];
  vi.stubGlobal('matchMedia', () => ({
    get matches() {
      return wide;
    },
    addEventListener: (_: string, fn: () => void) => mediaListeners.add(fn),
    removeEventListener: (_: string, fn: () => void) => mediaListeners.delete(fn),
  }));
  vi.stubGlobal('ResizeObserver', FakeResizeObserver);
  vi.stubGlobal('requestAnimationFrame', (fn: FrameRequestCallback) => setTimeout(() => fn(0), 0));
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  document.body.innerHTML = '';
});

describe('Flow tier (P1-1.6)', () => {
  it('observes #content with no data-sidebar set, and follows a media flip', () => {
    const { root } = setup();
    wide = false;
    render(flow, { container: root });
    expect(observed).toContain(document.getElementById('content'));
    expect(columns(root)).toBe(0);
    act(() => {
      wide = true;
      mediaListeners.forEach((fn) => fn());
    });
    expect(columns(root)).toBe(2);
  });

  it('follows a #content resize', () => {
    const { root } = setup();
    render(flow, { container: root });
    expect(columns(root)).toBe(2);
    act(() => {
      contentWidth = 1000;
      resizeCallbacks.forEach((fn) => fn());
    });
    expect(columns(root)).toBe(3);
    act(() => {
      contentWidth = 500;
      resizeCallbacks.forEach((fn) => fn());
    });
    expect(columns(root)).toBe(0);
  });

  it('re-reads on a data-sidebar change', async () => {
    const { app, root } = setup();
    render(flow, { container: root });
    expect(columns(root)).toBe(2);
    contentWidth = 1000; // the sidebar collapsed; no resize event is delivered here
    await act(async () => {
      app.setAttribute('data-sidebar', 'collapsed');
      await Promise.resolve();
    });
    expect(columns(root)).toBe(3);
    contentWidth = 700;
    await act(async () => {
      app.setAttribute('data-sidebar', 'expanded');
      await Promise.resolve();
    });
    expect(columns(root)).toBe(2);
  });
});

describe('Flow freeze (P1-1.3)', () => {
  it('keeps its tier while a dialog[open] exists, then follows after it is removed', async () => {
    const { root } = setup();
    render(flow, { container: root });
    expect(columns(root)).toBe(2);
    const dialog = document.createElement('dialog');
    document.body.append(dialog);
    dialog.setAttribute('open', '');
    await act(async () => {
      await Promise.resolve();
    });
    act(() => {
      contentWidth = 1000;
      resizeCallbacks.forEach((fn) => fn());
    });
    expect(columns(root)).toBe(2);
    await act(async () => {
      dialog.remove();
      await Promise.resolve();
    });
    expect(columns(root)).toBe(3);
  });

  it('follows a dialog that closes by its close event', async () => {
    const { root } = setup();
    render(flow, { container: root });
    const dialog = document.createElement('dialog');
    document.body.append(dialog);
    dialog.setAttribute('open', '');
    await act(async () => {
      await Promise.resolve();
    });
    act(() => {
      contentWidth = 1000;
      resizeCallbacks.forEach((fn) => fn());
    });
    expect(columns(root)).toBe(2);
    await act(async () => {
      dialog.removeAttribute('open');
      dialog.dispatchEvent(new Event('close'));
      await Promise.resolve();
    });
    expect(columns(root)).toBe(3);
    dialog.remove();
  });
});

describe('Flow focus (P1-1.1)', () => {
  it('a resize with the same tier leaves focus alone', async () => {
    const { root } = setup();
    document.getElementById('content')?.insertAdjacentHTML('afterbegin', '<h1 id="h">T</h1>');
    render(flow, { container: root });
    const gone = document.createElement('button');
    document.getElementById('content')?.append(gone);
    gone.focus();
    gone.remove();
    const heading = document.getElementById('h') as HTMLElement;
    const focus = vi.spyOn(heading, 'focus');
    act(() => {
      contentWidth = 720; // still mid
      resizeCallbacks.forEach((fn) => fn());
    });
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20));
    });
    expect(document.activeElement).toBe(document.body);
    expect(focus).not.toHaveBeenCalled();
  });
});
