// @vitest-environment jsdom
import { act, cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { usePresence } from '../use-presence';

interface Row {
  id: string;
}
const rowsOf = (...ids: string[]): Row[] => ids.map((id) => ({ id }));

function List({ items }: { items: Row[] }) {
  const { rows, listProps } = usePresence(items, (r) => r.id);
  return (
    <ul aria-label="things" {...listProps}>
      {rows.map(({ key }) => (
        <li key={key} data-id={key} className="line">
          {key}
        </li>
      ))}
    </ul>
  );
}

const reduce = (on: boolean) =>
  vi.stubGlobal(
    'matchMedia',
    (query: string) =>
      ({ matches: on && query.includes('reduce'), media: query }) as unknown as MediaQueryList,
  );
const li = (container: HTMLElement, id: string) =>
  container.querySelector<HTMLElement>(`li[data-id="${id}"]`);
const leave = (el: HTMLElement) => fireEvent.animationEnd(el);

beforeEach(() => reduce(false));
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('use-presence (SPEC-petcare-003 5.12.4)', () => {
  it('M4-2: a removed key leaves once, comes back with its node, and goes at once under reduce', () => {
    const { container, rerender } = render(<List items={rowsOf('a', 'b', 'c')} />);
    const b = li(container, 'b');
    expect(b).not.toBeNull();

    // A removed key stays, as leaving, inert and hidden, until its animation ends.
    rerender(<List items={rowsOf('a', 'c')} />);
    expect(li(container, 'b')).toBe(b);
    expect(b?.classList.contains('leaving')).toBe(true);
    expect(b?.hasAttribute('inert')).toBe(true);
    expect(b?.getAttribute('aria-hidden')).toBe('true');
    expect([...container.querySelectorAll('li')].map((e) => e.dataset.id)).toEqual(['a', 'b', 'c']);
    leave(b as HTMLElement);
    expect(li(container, 'b')).toBeNull();

    // A key back during the exit keeps its node and is live again.
    rerender(<List items={rowsOf('a', 'c')} />);
    const c = li(container, 'c');
    rerender(<List items={rowsOf('a')} />);
    expect(c?.classList.contains('leaving')).toBe(true);
    rerender(<List items={rowsOf('a', 'c')} />);
    expect(li(container, 'c')).toBe(c);
    expect(container.querySelectorAll('li[data-id="c"]')).toHaveLength(1);
    expect(c?.classList.contains('leaving')).toBe(false);
    expect(c?.hasAttribute('inert')).toBe(false);
    expect(c?.hasAttribute('aria-hidden')).toBe(false);
    // The exit that was cancelled does not remove the row when its event arrives late.
    leave(c as HTMLElement);
    expect(li(container, 'c')).toBe(c);

    // Under reduce a removed key goes at once: nothing is held.
    reduce(true);
    rerender(<List items={rowsOf('a')} />);
    expect(li(container, 'c')).toBeNull();
    expect(container.querySelector('.leaving')).toBeNull();
  });

  it('lets go of focus inside a row that starts to leave', () => {
    function Buttons({ items }: { items: Row[] }) {
      const { rows, listProps } = usePresence(items, (r) => r.id);
      return (
        <ul {...listProps}>
          {rows.map(({ key }) => (
            <li key={key}>
              <button type="button">{key}</button>
            </li>
          ))}
        </ul>
      );
    }
    const { getByText, rerender } = render(<Buttons items={rowsOf('a', 'b')} />);
    getByText('a').focus();
    expect(document.activeElement).toBe(getByText('a'));
    rerender(<Buttons items={rowsOf('b')} />);
    expect(getByText('a')).toBeTruthy();
    expect(document.activeElement).toBe(document.body);
  });

  it('keeps a leaving key after the key that was before it, and ends on a timer when no event comes', () => {
    vi.useFakeTimers();
    const { container, rerender } = render(<List items={rowsOf('a', 'b', 'c')} />);
    rerender(<List items={rowsOf('a', 'c')} />);
    expect([...container.querySelectorAll('li')].map((e) => e.dataset.id)).toEqual(['a', 'b', 'c']);
    act(() => {
      vi.advanceTimersByTime(400);
    });
    expect([...container.querySelectorAll('li')].map((e) => e.dataset.id)).toEqual(['a', 'c']);
  });

  it('waits while the exit is paused, and ends on its animation event', () => {
    vi.useFakeTimers();
    const { container, rerender } = render(<List items={rowsOf('a', 'b')} />);
    const b = li(container, 'b') as HTMLElement;
    b.getAnimations = () => [{ playState: 'paused' } as unknown as Animation];
    rerender(<List items={rowsOf('a')} />);
    act(() => {
      vi.advanceTimersByTime(400);
    });
    expect(li(container, 'b')).toBe(b);
    leave(b);
    expect(li(container, 'b')).toBeNull();
  });

  it('moves the rows below a gone row by FLIP, and starts nothing under reduce', () => {
    const animate = vi.fn();
    Element.prototype.animate = animate as unknown as typeof Element.prototype.animate;
    const tops = new Map<string, number>([
      ['a', 0],
      ['b', 40],
      ['c', 80],
    ]);
    const proto = HTMLElement.prototype;
    Object.defineProperty(proto, 'offsetTop', {
      configurable: true,
      get(this: HTMLElement) {
        const own = this.dataset.id ? tops.get(this.dataset.id) : 0;
        return own ?? 0;
      },
    });
    const { container, rerender } = render(<List items={rowsOf('a', 'b', 'c')} />);
    rerender(<List items={rowsOf('a', 'c')} />);
    expect(animate).not.toHaveBeenCalled();
    tops.set('c', 40);
    leave(li(container, 'b') as HTMLElement);
    expect(animate).toHaveBeenCalledTimes(1);
    expect(animate.mock.calls[0]?.[0]).toEqual([
      { transform: 'translateY(40px)' },
      { transform: 'translateY(0)' },
    ]);
    animate.mockClear();
    reduce(true);
    tops.set('c', 0);
    rerender(<List items={rowsOf('c')} />);
    expect(animate).not.toHaveBeenCalled();
    Reflect.deleteProperty(proto, 'offsetTop');
    Reflect.deleteProperty(Element.prototype, 'animate');
  });

  describe('FLIP measures at a change of keys only (F-14)', () => {
    const proto = HTMLElement.prototype;
    let animate: ReturnType<typeof vi.fn>;
    let reads: number;
    let offset: number;
    const base = new Map<string, number>([
      ['a', 0],
      ['b', 40],
      ['c', 80],
    ]);
    beforeEach(() => {
      animate = vi.fn();
      reads = 0;
      offset = 0;
      Element.prototype.animate = animate as unknown as typeof Element.prototype.animate;
      Object.defineProperty(proto, 'offsetTop', {
        configurable: true,
        get(this: HTMLElement) {
          reads += 1;
          const id = this.dataset.id;
          // With `b` in the list, `c` stands at 80 (it is 40 without it), whatever `base` says.
          const own =
            id === 'c' && this.parentElement?.querySelector('[data-id="b"]')
              ? 80
              : base.get(id ?? '');
          return (own ?? 0) + offset;
        },
      });
    });
    afterEach(() => {
      Reflect.deleteProperty(proto, 'offsetTop');
      Reflect.deleteProperty(Element.prototype, 'animate');
    });

    it('does not measure or move rows on a commit that changed no key', () => {
      const { rerender } = render(<List items={rowsOf('a', 'b', 'c')} />);
      reads = 0;
      offset = 100;
      rerender(<List items={rowsOf('a', 'b', 'c')} />);
      expect(reads).toBe(0);
      expect(animate).not.toHaveBeenCalled();
    });

    it('takes the first positions when the key goes, not from an older commit', () => {
      const { container, rerender } = render(<List items={rowsOf('a', 'b', 'c')} />);
      // The page moved (a banner) before the key goes: that is not the row's doing.
      offset = 100;
      rerender(<List items={rowsOf('a', 'c')} />);
      base.set('c', 40);
      leave(li(container, 'b') as HTMLElement);
      expect(animate).toHaveBeenCalledTimes(1);
      expect(animate.mock.calls[0]?.[0]).toEqual([
        { transform: 'translateY(40px)' },
        { transform: 'translateY(0)' },
      ]);
      base.set('c', 80);
    });

    it('moves only the rows whose place changed by the key that came', () => {
      base.set('c', 40);
      const { rerender } = render(<List items={rowsOf('a', 'c')} />);
      rerender(<List items={rowsOf('a', 'b', 'c')} />);
      expect(animate).toHaveBeenCalledTimes(1);
      expect(animate.mock.calls[0]?.[0]).toEqual([
        { transform: 'translateY(-40px)' },
        { transform: 'translateY(0)' },
      ]);
    });
  });

  it('waits on a running exit past the timer, up to a cap (F-15)', async () => {
    vi.useFakeTimers();
    const { container, rerender } = render(<List items={rowsOf('a', 'b', 'c')} />);
    let finish: () => void = () => undefined;
    const finished = new Promise<void>((resolve) => (finish = resolve));
    (li(container, 'b') as HTMLElement).getAnimations = () => [
      { playState: 'running', finished } as unknown as Animation,
    ];
    rerender(<List items={rowsOf('a', 'c')} />);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(400);
    });
    expect(li(container, 'b')).not.toBeNull();
    finish();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(li(container, 'b')).toBeNull();
  });

  it('drops a running exit that never finishes once the cap has passed (F-15)', async () => {
    vi.useFakeTimers();
    const { container, rerender } = render(<List items={rowsOf('a', 'b')} />);
    (li(container, 'b') as HTMLElement).getAnimations = () => [
      {
        playState: 'running',
        finished: new Promise<void>(() => undefined),
      } as unknown as Animation,
    ];
    rerender(<List items={rowsOf('a')} />);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(400);
    });
    expect(li(container, 'b')).not.toBeNull();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(3000);
    });
    expect(li(container, 'b')).toBeNull();
  });

  it('keeps a key that only a filter hides: it does not leave (F-16)', () => {
    const all = rowsOf('a', 'b', 'c');
    function Cut({ items }: { items: Row[] }) {
      const { rows, listProps } = usePresence(items, (r) => r.id, { all });
      return (
        <ul {...listProps}>
          {rows.map(({ key }) => (
            <li key={key} data-id={key} />
          ))}
        </ul>
      );
    }
    const { container, rerender } = render(<Cut items={rowsOf('a', 'b', 'c')} />);
    rerender(<Cut items={rowsOf('a', 'b')} />);
    expect(container.querySelectorAll('li')).toHaveLength(2);
    expect(container.querySelector('.leaving')).toBeNull();
  });
});
