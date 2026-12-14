// @vitest-environment jsdom
import { act, cleanup, render, screen } from '@testing-library/react';
import { useEffect, useState, type SyntheticEvent } from 'react';
import { returnFocus } from '../../features/shared/form-stack/opener';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { Dialog } from '../Dialog';
import { Sheet } from '../Sheet';

// jsdom has no <dialog> modal API; this stands in for it.
beforeAll(() => {
  HTMLDialogElement.prototype.showModal = function showModal() {
    this.setAttribute('open', '');
  };
  HTMLDialogElement.prototype.close = function close() {
    this.removeAttribute('open');
  };
});
afterEach(cleanup);

describe('Sheet and Dialog placement (SPEC-petcare-004 5.6)', () => {
  it('is a labelled drawer by default and carries the variant it was given', () => {
    const { rerender } = render(
      <Sheet open label="Add expense" onClose={() => {}}>
        <p>body</p>
      </Sheet>,
    );
    const drawer = screen.getByRole('dialog', { name: 'Add expense' });
    expect(drawer.getAttribute('data-variant')).toBe('drawer');
    rerender(
      <Sheet open label="Log something" variant="wide" onClose={() => {}}>
        <p>body</p>
      </Sheet>,
    );
    expect(screen.getByRole('dialog', { name: 'Log something' }).getAttribute('data-variant')).toBe(
      'wide',
    );
  });

  it('keeps its body out of the page while closed', () => {
    render(
      <Sheet open={false} label="Closed" variant="dialog" onClose={() => {}}>
        <p>body</p>
      </Sheet>,
    );
    expect(screen.queryByText('body')).toBeNull();
  });

  it('calls onCancel for a dialog cancel event, and lets it keep the sheet open', () => {
    const onClose = vi.fn();
    const onCancel = vi.fn((event: SyntheticEvent<HTMLDialogElement>) => event.preventDefault());
    render(
      <Sheet open label="Stacked" onClose={onClose} onCancel={onCancel}>
        <p>body</p>
      </Sheet>,
    );
    const dialog = screen.getByRole('dialog', { name: 'Stacked' });
    const event = new Event('cancel', { cancelable: true });
    dialog.dispatchEvent(event);
    expect(onCancel).toHaveBeenCalledTimes(1);
    expect(event.defaultPrevented).toBe(true);
    expect(onClose).not.toHaveBeenCalled();
  });

  it('gives a confirmation its title as its name, and `mid` as its size', () => {
    render(
      <Dialog open title="Receipt" size="mid" onClose={() => {}}>
        <p>image</p>
      </Dialog>,
    );
    const dialog = screen.getByRole('dialog', { name: 'Receipt' });
    expect(dialog.getAttribute('data-size')).toBe('mid');
  });
});

describe('focus after a close (UQ-10)', () => {
  // The stand-in close() gives focus back to nobody, as Chromium does when the control focused at open was
  // disabled or swapped. The owner's effect, which runs after the dialog's, must see focus lost, not inside.
  function Owner({ open, kind }: { open: boolean; kind: 'sheet' | 'dialog' }) {
    useEffect(() => {
      if (!open && document.activeElement === document.body)
        document.getElementById('opener')?.focus();
    }, [open]);
    const body = (
      <button type="button" id="done">
        Done
      </button>
    );
    return (
      <>
        <button type="button" id="opener">
          Open
        </button>
        {kind === 'sheet' ? (
          <Sheet open={open} label="Link" onClose={() => {}}>
            {body}
          </Sheet>
        ) : (
          <Dialog open={open} title="Link" onClose={() => {}}>
            {body}
          </Dialog>
        )}
      </>
    );
  }

  for (const kind of ['sheet', 'dialog'] as const) {
    it(`a ${kind} closed from inside gives up focus, so its owner returns it to the opener`, () => {
      const { rerender } = render(<Owner open kind={kind} />);
      document.getElementById('done')?.focus();
      expect(document.activeElement?.id).toBe('done');
      rerender(<Owner open={false} kind={kind} />);
      expect(document.activeElement?.id).toBe('opener');
    });
  }
});

describe('a close the browser started (Escape), and the event of our own close', () => {
  // Escape: the browser closes the dialog and fires `close`; the owner then sets `open` false. With no opener to
  // restore, focus is still on the control inside the closed dialog: returnFocus must count it as lost (DEF-075).
  function Calendar({ kind }: { kind: 'sheet' | 'dialog' }) {
    const [open, setOpen] = useState(true);
    useEffect(() => {
      if (!open) returnFocus('cal-switch');
    }, [open]);
    const body = (
      <button type="button" id="done">
        Done
      </button>
    );
    return (
      <>
        <button type="button" data-focus="cal-switch" id="opener">
          Calendar feed
        </button>
        {kind === 'sheet' ? (
          <Sheet open={open} label="Link" onClose={() => setOpen(false)}>
            {body}
          </Sheet>
        ) : (
          <Dialog open={open} title="Link" onClose={() => setOpen(false)}>
            {body}
          </Dialog>
        )}
      </>
    );
  }

  for (const kind of ['sheet', 'dialog'] as const) {
    it(`Escape on a ${kind}: focus inside the closed dialog counts as lost and goes to the opener`, () => {
      render(<Calendar kind={kind} />);
      document.getElementById('done')?.focus();
      const dialog = screen.getByRole('dialog', { name: 'Link' });
      act(() => {
        dialog.removeAttribute('open');
        dialog.dispatchEvent(new Event('close'));
      });
      expect(document.activeElement?.id).toBe('opener');
    });

    it(`the close event of its own close() does not reach onClose of a ${kind} asked again (S2-8)`, () => {
      const onClose = vi.fn();
      const ui = (open: boolean) =>
        kind === 'sheet' ? (
          <Sheet open={open} label="Ask" onClose={onClose}>
            <p>body</p>
          </Sheet>
        ) : (
          <Dialog open={open} title="Ask" onClose={onClose}>
            <p>body</p>
          </Dialog>
        );
      const { rerender, container } = render(ui(true));
      const dialog = container.ownerDocument.querySelector('dialog') as HTMLDialogElement;
      rerender(ui(false));
      rerender(ui(true));
      // The event close() queued arrives late, after the dialog was asked again.
      act(() => {
        dialog.dispatchEvent(new Event('close'));
      });
      expect(onClose).not.toHaveBeenCalled();
      expect(dialog.open).toBe(true);
      // A close the browser starts still reaches onClose.
      act(() => {
        dialog.removeAttribute('open');
        dialog.dispatchEvent(new Event('close'));
      });
      expect(onClose).toHaveBeenCalledTimes(1);
    });
  }
});

describe('Sheet exit hold (SPEC-petcare-003 5.12.2)', () => {
  const proto = HTMLDialogElement.prototype;
  const never = () => new Promise<void>(() => undefined);
  const fake = (endTime: number, finished: Promise<unknown>) => ({
    effect: { getComputedTiming: () => ({ endTime }) },
    finished,
  });

  it('M2-4: the body stays through the exit, ends at the cap, and a reopen keeps the node', async () => {
    const baseClose = proto.close;
    const baseShow = proto.showModal;
    const log: string[] = [];
    proto.close = function close(this: HTMLDialogElement) {
      log.push(`close inert=${this.hasAttribute('inert')}`);
      baseClose.call(this);
    };
    proto.showModal = function showModal(this: HTMLDialogElement) {
      log.push(`show inert=${this.hasAttribute('inert')}`);
      baseShow.call(this);
    };
    let animations: unknown[] = [];
    Object.defineProperty(proto, 'getAnimations', {
      configurable: true,
      value: () => animations,
    });
    try {
      const onExited = vi.fn();
      const sheet = (open: boolean) => (
        <Sheet open={open} label="Hold" onClose={() => {}} onExited={onExited}>
          <p>body</p>
        </Sheet>
      );

      // A finite animation pending: the body stays, close() ran before inert, then it goes.
      let settle: () => void = () => undefined;
      animations = [
        fake(
          240,
          new Promise<void>((resolve) => {
            settle = resolve;
          }),
        ),
        fake(Number.POSITIVE_INFINITY, never()),
      ];
      const { rerender, container } = render(sheet(true));
      const dialog = container.querySelector('dialog') as HTMLDialogElement;
      rerender(sheet(false));
      expect(screen.queryByText('body')).not.toBeNull();
      expect(dialog.hasAttribute('inert')).toBe(true);
      expect(dialog.getAttribute('aria-hidden')).toBe('true');
      expect(log).toContain('close inert=false');
      expect(onExited).not.toHaveBeenCalled();
      await act(async () => {
        settle();
      });
      expect(screen.queryByText('body')).toBeNull();
      expect(onExited).toHaveBeenCalledTimes(1);

      // Reopening during the hold keeps the same node and clears inert before showModal.
      animations = [fake(240, never())];
      rerender(sheet(true));
      const node = screen.getByText('body');
      rerender(sheet(false));
      expect(screen.getByText('body')).toBe(node);
      log.length = 0;
      rerender(sheet(true));
      expect(screen.getByText('body')).toBe(node);
      expect(dialog.hasAttribute('inert')).toBe(false);
      expect(dialog.hasAttribute('aria-hidden')).toBe(false);
      expect(log).toEqual(['show inert=false']);
      expect(onExited).toHaveBeenCalledTimes(1);

      // An animation that never settles ends at the cap: 10 x --dur-3 (240 ms without a token).
      vi.useFakeTimers();
      animations = [fake(240, never())];
      rerender(sheet(false));
      act(() => {
        vi.advanceTimersByTime(2399);
      });
      expect(screen.queryByText('body')).not.toBeNull();
      act(() => {
        vi.advanceTimersByTime(1);
      });
      expect(screen.queryByText('body')).toBeNull();
      expect(onExited).toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
      proto.close = baseClose;
      proto.showModal = baseShow;
      Reflect.deleteProperty(proto, 'getAnimations');
    }
  });

  it('F-03: a caller that empties its body and label on close still shows them during the exit', async () => {
    let settle: () => void = () => undefined;
    let running = true;
    Object.defineProperty(proto, 'getAnimations', {
      configurable: true,
      value: () =>
        running
          ? [
              fake(
                240,
                new Promise<void>((resolve) => {
                  settle = resolve;
                }),
              ),
            ]
          : [],
    });
    try {
      const onExited = vi.fn();
      const sheet = (open: boolean) => (
        <Sheet open={open} label={open ? 'Edit' : ''} onClose={() => {}} onExited={onExited}>
          {open ? <p>body</p> : null}
        </Sheet>
      );
      const { rerender, container } = render(sheet(true));
      const dialog = container.querySelector('dialog') as HTMLDialogElement;
      rerender(sheet(false));
      expect(screen.queryByText('body')).not.toBeNull();
      expect(dialog.getAttribute('aria-label')).toBe('Edit');
      expect(dialog.hasAttribute('inert')).toBe(true);
      expect(dialog.getAttribute('aria-hidden')).toBe('true');
      await act(async () => {
        running = false;
        settle();
      });
      expect(screen.queryByText('body')).toBeNull();
      expect(onExited).toHaveBeenCalledTimes(1);
      // Opened again with no body yet: nothing old comes back.
      rerender(
        <Sheet open label="Edit" onClose={() => {}}>
          {null}
        </Sheet>,
      );
      expect(screen.queryByText('body')).toBeNull();
    } finally {
      Reflect.deleteProperty(proto, 'getAnimations');
    }
  });

  it('F-03: a cancelled exit transition whose replacement still runs does not end the exit', async () => {
    // Chromium can cancel a transition and start it again on the style update after the close (a retarget):
    // the first `finished` rejects with AbortError while the new transition still runs.
    let cancel: (reason: unknown) => void = () => undefined;
    let settle: () => void = () => undefined;
    const first = fake(
      240,
      new Promise<void>((_, no) => {
        cancel = no;
      }),
    );
    const second = fake(
      240,
      new Promise<void>((resolve) => {
        settle = resolve;
      }),
    );
    let animations: unknown[] = [first];
    Object.defineProperty(proto, 'getAnimations', {
      configurable: true,
      value: () => animations,
    });
    try {
      const onExited = vi.fn();
      const sheet = (open: boolean) => (
        <Sheet open={open} label="Calendar" variant="dialog" onClose={() => {}} onExited={onExited}>
          <p>body</p>
        </Sheet>
      );
      const { rerender } = render(sheet(true));
      rerender(sheet(false));
      await act(async () => {
        animations = [second];
        cancel(new DOMException('The animation was cancelled', 'AbortError'));
      });
      expect(screen.queryByText('body')).not.toBeNull();
      expect(onExited).not.toHaveBeenCalled();
      await act(async () => {
        animations = [];
        settle();
      });
      expect(screen.queryByText('body')).toBeNull();
      expect(onExited).toHaveBeenCalledTimes(1);
    } finally {
      Reflect.deleteProperty(proto, 'getAnimations');
    }
  });

  it('F-03: with no animation yet when the close runs, the exit is read again on the next frame', async () => {
    const frames: FrameRequestCallback[] = [];
    vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => frames.push(cb));
    vi.stubGlobal('cancelAnimationFrame', () => undefined);
    let animations: unknown[] = [];
    Object.defineProperty(proto, 'getAnimations', {
      configurable: true,
      value: () => animations,
    });
    try {
      const onExited = vi.fn();
      const sheet = (open: boolean) => (
        <Sheet open={open} label="Log" variant="wide" onClose={() => {}} onExited={onExited}>
          {open ? <p>body</p> : null}
        </Sheet>
      );
      const { rerender } = render(sheet(true));
      rerender(sheet(false));
      // Nothing runs yet: the body stays until the next frame has been read.
      expect(screen.queryByText('body')).not.toBeNull();
      let settle: () => void = () => undefined;
      await act(async () => {
        animations = [
          fake(
            240,
            new Promise<void>((resolve) => {
              settle = resolve;
            }),
          ),
        ];
        frames.splice(0).forEach((frame) => frame(0));
      });
      expect(screen.queryByText('body')).not.toBeNull();
      expect(onExited).not.toHaveBeenCalled();
      await act(async () => {
        animations = [];
        settle();
      });
      expect(screen.queryByText('body')).toBeNull();
      expect(onExited).toHaveBeenCalledTimes(1);

      // Still nothing on the next frame: the exit ends then.
      rerender(sheet(true));
      rerender(sheet(false));
      expect(screen.queryByText('body')).not.toBeNull();
      await act(async () => {
        frames.splice(0).forEach((frame) => frame(0));
      });
      expect(screen.queryByText('body')).toBeNull();
      expect(onExited).toHaveBeenCalledTimes(2);
    } finally {
      vi.unstubAllGlobals();
      Reflect.deleteProperty(proto, 'getAnimations');
    }
  });

  it('F-03: the cap reads a minified `--dur-3: .24s` as 2400 ms, not 2.4 ms', () => {
    // The built stylesheet is minified: `240ms` becomes `.24s`, which a plain parseFloat read as 0.24.
    document.documentElement.style.setProperty('--dur-3', '.24s');
    vi.useFakeTimers();
    Object.defineProperty(proto, 'getAnimations', {
      configurable: true,
      value: () => [fake(240, never())],
    });
    try {
      const onExited = vi.fn();
      const sheet = (open: boolean) => (
        <Sheet open={open} label="Hold" onClose={() => {}} onExited={onExited}>
          <p>body</p>
        </Sheet>
      );
      const { rerender } = render(sheet(true));
      rerender(sheet(false));
      act(() => {
        vi.advanceTimersByTime(3);
      });
      expect(screen.queryByText('body')).not.toBeNull();
      act(() => {
        vi.advanceTimersByTime(2396);
      });
      expect(screen.queryByText('body')).not.toBeNull();
      expect(onExited).not.toHaveBeenCalled();
      act(() => {
        vi.advanceTimersByTime(1);
      });
      expect(screen.queryByText('body')).toBeNull();
      expect(onExited).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
      document.documentElement.style.removeProperty('--dur-3');
      Reflect.deleteProperty(proto, 'getAnimations');
    }
  });

  it('F-03: under reduced motion a body the caller dropped is not kept at all', () => {
    vi.stubGlobal('matchMedia', (query: string) => ({
      matches: query.includes('reduce'),
      media: query,
      addEventListener: () => {},
      removeEventListener: () => {},
    }));
    Object.defineProperty(proto, 'getAnimations', {
      configurable: true,
      value: () => [fake(240, never())],
    });
    try {
      const sheet = (open: boolean) => (
        <Sheet open={open} label="Edit" onClose={() => {}}>
          {open ? <p>body</p> : null}
        </Sheet>
      );
      const { rerender } = render(sheet(true));
      rerender(sheet(false));
      expect(screen.queryByText('body')).toBeNull();
    } finally {
      vi.unstubAllGlobals();
      Reflect.deleteProperty(proto, 'getAnimations');
    }
  });
});
