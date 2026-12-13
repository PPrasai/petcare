// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { routeViewTransition } from '../view-transition';

type Info = { pathChanged: boolean };
type Option = { types: (info: Info) => string[] | false };

function stub(opts: { selector?: boolean; start?: boolean; reduce?: boolean }) {
  const reduce = { matches: opts.reduce ?? false };
  vi.stubGlobal('CSS', { supports: vi.fn(() => opts.selector ?? true) });
  vi.stubGlobal(
    'matchMedia',
    vi.fn(() => reduce),
  );
  (document as unknown as Record<string, unknown>).startViewTransition =
    opts.start === false ? undefined : vi.fn();
  return reduce;
}

function popstate(hasUAVisualTransition: boolean) {
  const e = new Event('popstate');
  Object.assign(e, { hasUAVisualTransition });
  window.dispatchEvent(e);
}

afterEach(() => {
  vi.unstubAllGlobals();
  delete (document as unknown as Record<string, unknown>).startViewTransition;
});

describe('routeViewTransition', () => {
  it('M4-5: the option animates only a path change the browser has not animated', () => {
    stub({ selector: false });
    expect(routeViewTransition()).toBe(false);

    stub({ start: false });
    expect(routeViewTransition()).toBe(false);

    const reduce = stub({});
    const option = routeViewTransition() as Option;
    expect(option).not.toBe(false);
    expect(option.types({ pathChanged: false })).toBe(false);
    expect(option.types({ pathChanged: true })).toEqual(['route']);

    // reduce is read at each navigation
    reduce.matches = true;
    expect(option.types({ pathChanged: true })).toBe(false);
    reduce.matches = false;
    expect(option.types({ pathChanged: true })).toEqual(['route']);

    // a Back the browser already animated is not animated twice; the next navigation clears it
    popstate(true);
    expect(option.types({ pathChanged: true })).toBe(false);
    expect(option.types({ pathChanged: true })).toEqual(['route']);
    popstate(false);
    expect(option.types({ pathChanged: true })).toEqual(['route']);
  });
});
