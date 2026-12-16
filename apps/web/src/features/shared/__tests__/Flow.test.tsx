// @vitest-environment jsdom
import { act, cleanup, fireEvent, render } from '@testing-library/react';
import { useState } from 'react';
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

// M1-2 (SPEC-petcare-003 5.12.1 "Single-mount panels"): with `flat` a panel is rendered once, in a host
// that the layout effect moves between containers it builds itself.
function Counter() {
  const [n, setN] = useState(0);
  return (
    <div data-area="a">
      <button type="button" onClick={() => setN(n + 1)}>
        count
      </button>
      <output>{n}</output>
    </div>
  );
}

/** A browser resets the scroll position of what is moved with `insertBefore`; jsdom does not. */
function resetScrollOnMove() {
  const original = Node.prototype.insertBefore;
  const spy = vi.spyOn(Node.prototype, 'insertBefore').mockImplementation(function <T extends Node>(
    this: Node,
    node: T,
    child: Node | null,
  ) {
    if (node instanceof Element) {
      for (const el of [node, ...node.querySelectorAll('*')]) {
        if (el instanceof HTMLElement && el.dataset.area !== undefined) el.scrollTop = 0;
      }
    }
    return original.call(this, node, child) as T;
  });
  return spy;
}

describe('Flow flat (M1-2)', () => {
  const FLAT_GROUPS = ['a', ['b', 'c', 'd']];
  const flatPanels = {
    a: <Counter />,
    b: (
      <div data-area="b">
        <input aria-label="typed" />
      </div>
    ),
    c: <p data-area="c">C</p>,
    d: null,
  };
  const flatFlow = <Flow layout="x" panels={flatPanels} plan={PLAN} flat={FLAT_GROUPS} />;
  /** The tree under the root: a host is its panel's key, a container is the array of its hosts. */
  const shape = (root: HTMLElement): unknown[] =>
    Array.from(root.querySelector('.two')?.children ?? []).map((child) =>
      child.classList.contains('fh')
        ? child.firstElementChild?.getAttribute('data-area')
        : Array.from(child.children).map((h) => h.firstElementChild?.getAttribute('data-area')),
    );
  const go = (tier: 'flat' | 'mid' | 'wide') => {
    act(() => {
      wide = tier !== 'flat';
      contentWidth = tier === 'wide' ? 1000 : 700;
      mediaListeners.forEach((fn) => fn());
      resizeCallbacks.forEach((fn) => fn());
    });
  };
  const SHAPES = {
    flat: ['a', ['b', 'c']],
    mid: [['a', 'c'], ['b']],
    wide: [['a'], ['b'], ['c']],
  } as const;

  it('M1-2: with flat each panel renders once and keeps its state, focus and scroll across the tiers', () => {
    const { root } = setup();
    wide = false;
    const insert = resetScrollOnMove();
    const view = render(flatFlow, { container: root });
    expect(shape(root)).toEqual(SHAPES.flat);
    // a panel that is null has no host
    expect(root.querySelectorAll('.fh')).toHaveLength(3);

    const a = root.querySelector('[data-area="a"]') as HTMLElement;
    const input = root.querySelector('input') as HTMLInputElement;
    fireEvent.click(root.querySelector('button') as HTMLElement);
    expect(root.querySelector('output')?.textContent).toBe('1');
    input.value = 'typed text';
    let scrolled = 0;
    Object.defineProperty(a, 'scrollTop', {
      configurable: true,
      get: () => scrolled,
      set: (v: number) => {
        scrolled = v;
      },
    });
    a.scrollTop = 40;

    for (const tier of ['mid', 'wide', 'flat', 'mid'] as const) {
      input.focus();
      go(tier);
      expect(shape(root)).toEqual(SHAPES[tier]);
      for (const key of ['a', 'b', 'c']) {
        expect(root.querySelectorAll(`[data-area="${key}"]`)).toHaveLength(1);
      }
      // the same nodes, with their state
      expect(root.querySelector('[data-area="a"]')).toBe(a);
      expect(root.querySelector('input')).toBe(input);
      expect(input.value).toBe('typed text');
      expect(root.querySelector('output')?.textContent).toBe('1');
      expect(document.activeElement).toBe(input);
      expect(a.scrollTop).toBe(40);
      // data-last: the last host of each column, none outside a column
      const lasts = Array.from(root.querySelectorAll('.fh[data-last]')).map((h) =>
        h.firstElementChild?.getAttribute('data-area'),
      );
      expect(lasts).toEqual(tier === 'flat' ? [] : tier === 'mid' ? ['c', 'b'] : ['a', 'b', 'c']);
      // the containers are not React children: a re-render keeps them
      const before = Array.from(root.querySelector('.two')?.children ?? []);
      view.rerender(flatFlow);
      expect(Array.from(root.querySelector('.two')?.children ?? [])).toEqual(before);
    }
    // the root carries the grid only while the tier is not flat
    go('flat');
    const two = root.querySelector('.two') as HTMLElement;
    expect(two.hasAttribute('data-flow')).toBe(false);
    expect(two.style.gridTemplateColumns).toBe('');
    go('wide');
    expect(two.hasAttribute('data-flow')).toBe(true);
    expect(two.style.gridTemplateColumns).toBe('minmax(0, 1fr) minmax(0, 1fr) minmax(0, 1fr)');
    expect(root.querySelector('.two')).toBe(two);
    expect(insert).toHaveBeenCalled();
  });

  it('F-28: a re-render that finds every host in place reads no scroll position', () => {
    const { root } = setup();
    wide = false;
    const view = render(flatFlow, { container: root });
    const b = root.querySelector('[data-area="b"]') as HTMLElement;
    const reads = vi.fn(() => 0);
    Object.defineProperty(b, 'scrollTop', { configurable: true, get: reads, set: () => undefined });
    view.rerender(flatFlow);
    view.rerender(flatFlow);
    expect(reads).not.toHaveBeenCalled();
    // a tier change still moves the hosts and keeps the scroll
    go('wide');
    expect(shape(root)).toEqual(SHAPES.wide);
    expect(reads).toHaveBeenCalled();
  });

  it('M1-2: a move uses moveBefore where the browser has it', () => {
    const { root } = setup();
    wide = false;
    const moveBefore = vi.fn(function (this: Node, node: Node, child: Node | null) {
      return Node.prototype.insertBefore.call(this, node, child);
    });
    Object.defineProperty(Element.prototype, 'moveBefore', {
      value: moveBefore,
      configurable: true,
      writable: true,
    });
    try {
      render(flatFlow, { container: root });
      moveBefore.mockClear();
      go('wide');
      expect(shape(root)).toEqual(SHAPES.wide);
      expect(moveBefore).toHaveBeenCalled();
    } finally {
      delete (Element.prototype as { moveBefore?: unknown }).moveBefore;
    }
  });

  it('M1-2: the host of a panel with no data-area, a closed dialog, gets no data-last', () => {
    const { root } = setup();
    wide = true;
    contentWidth = 700;
    render(
      <Flow
        layout="x"
        panels={{ a: <p data-area="a">A</p>, b: <p data-area="b">B</p>, c: <dialog /> }}
        plan={{ wide: [[1, 'a', 'b', 'c']], mid: [[1, 'a', 'b', 'c']] }}
        flat={[['a', 'b', 'c']]}
      />,
      { container: root },
    );
    const lasts = Array.from(root.querySelectorAll('.fh[data-last]')).map((h) =>
      h.firstElementChild?.getAttribute('data-area'),
    );
    expect(lasts).toEqual(['b']);
  });
});
