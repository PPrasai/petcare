// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { beginTierChange, freezable, onTierRelease } from './tier-freeze';

// P1-1.3 (SPEC-petcare-003 5.9.1): the tier is frozen while a dialog[open] exists, released when
// none is left (close, or removal while open), and focus never stays on body after a tier change.
const flush = async () => {
  await Promise.resolve();
  await new Promise((resolve) => requestAnimationFrame(() => resolve(null)));
};

function openDialog(): HTMLDialogElement {
  const dialog = document.createElement('dialog');
  document.body.append(dialog);
  dialog.setAttribute('open', '');
  return dialog;
}

beforeEach(() => {
  document.body.innerHTML = '';
  vi.stubGlobal('requestAnimationFrame', (fn: FrameRequestCallback) => setTimeout(() => fn(0), 0));
});
afterEach(() => {
  vi.unstubAllGlobals();
});

describe('freezable', () => {
  it('reads live while no dialog is open', () => {
    let value = 'a';
    const read = freezable(() => value);
    expect(read()).toBe('a');
    value = 'b';
    expect(read()).toBe('b');
  });

  it('returns its last value while a dialog[open] exists, and the new one after it closes', () => {
    let value = 'a';
    const read = freezable(() => value);
    expect(read()).toBe('a');
    const dialog = openDialog();
    value = 'b';
    expect(read()).toBe('a');
    dialog.removeAttribute('open');
    expect(read()).toBe('b');
  });
});

describe('onTierRelease', () => {
  it('notifies when the last dialog[open] closes, not before', async () => {
    const notify = vi.fn();
    const off = onTierRelease(notify);
    const one = openDialog();
    const two = openDialog();
    await flush();
    one.removeAttribute('open');
    await flush();
    expect(notify).not.toHaveBeenCalled();
    two.removeAttribute('open');
    await flush();
    expect(notify).toHaveBeenCalledTimes(1);
    off();
  });

  it('notifies when an open dialog is removed from the DOM', async () => {
    const notify = vi.fn();
    const off = onTierRelease(notify);
    const dialog = openDialog();
    await flush();
    dialog.remove();
    await flush();
    expect(notify).toHaveBeenCalledTimes(1);
    off();
  });

  it('stops notifying after unsubscribe', async () => {
    const notify = vi.fn();
    onTierRelease(notify)();
    const dialog = openDialog();
    await flush();
    dialog.remove();
    await flush();
    expect(notify).not.toHaveBeenCalled();
  });
});

describe('focus after a tier change', () => {
  it('moves a detached focus target to the element with the same data-focus', async () => {
    document.body.innerHTML =
      '<main id="content"><h1>Title</h1><button data-focus="x" id="old">a</button></main>';
    const old = document.getElementById('old') as HTMLElement;
    old.focus();
    beginTierChange();
    old.remove();
    const fresh = document.createElement('button');
    fresh.dataset.focus = 'x';
    document.getElementById('content')?.append(fresh);
    await flush();
    expect(document.activeElement).toBe(fresh);
  });

  it('falls back to the first h1 or h2 in #content, giving it tabIndex -1', async () => {
    document.body.innerHTML =
      '<main id="content"><h2 id="h">Heading</h2><button id="old">a</button></main>';
    const old = document.getElementById('old') as HTMLElement;
    old.focus();
    beginTierChange();
    old.remove();
    await flush();
    const heading = document.getElementById('h') as HTMLElement;
    expect(document.activeElement).toBe(heading);
    expect(heading.tabIndex).toBe(-1);
  });

  it('treats a target that is still connected but lost focus (hidden by the new tier) as lost', async () => {
    document.body.innerHTML =
      '<main id="content"><h1 id="h">T</h1><button id="old">a</button></main>';
    const old = document.getElementById('old') as HTMLElement;
    old.focus();
    beginTierChange();
    old.blur();
    await flush();
    expect(document.activeElement).toBe(document.getElementById('h'));
  });

  it('leaves a connected focus target alone', async () => {
    document.body.innerHTML = '<main id="content"><h1>T</h1><input id="i"></main>';
    const input = document.getElementById('i') as HTMLElement;
    input.focus();
    beginTierChange();
    await flush();
    expect(document.activeElement).toBe(input);
  });

  it('on release, a dialog removed while open leaves focus on body: the heading gets it', async () => {
    document.body.innerHTML = '<main id="content"><h1 id="h">T</h1></main>';
    const off = onTierRelease(() => undefined);
    const dialog = openDialog();
    const inner = document.createElement('button');
    dialog.append(inner);
    inner.focus();
    await flush();
    dialog.remove();
    await flush();
    expect(document.activeElement).toBe(document.getElementById('h'));
    off();
  });

  it('a tier change with no dialog does not use the last focused element: body stays, no scroll', async () => {
    document.body.innerHTML =
      '<main id="content"><h1 id="h">T</h1><button id="gone">a</button></main>';
    const gone = document.getElementById('gone') as HTMLElement;
    gone.focus(); // recorded as the last focused element
    gone.remove(); // detached: focus is back on body
    const heading = document.getElementById('h') as HTMLElement;
    const focus = vi.spyOn(heading, 'focus');
    beginTierChange();
    await flush();
    expect(document.activeElement).toBe(document.body);
    expect(focus).not.toHaveBeenCalled();
    expect(heading.hasAttribute('tabindex')).toBe(false);
  });

  it('a release that lands while a plain check is pending is carried into that check', async () => {
    document.body.innerHTML =
      '<main id="content"><h1 id="h">T</h1><button id="gone">a</button></main>';
    const gone = document.getElementById('gone') as HTMLElement;
    gone.focus();
    gone.remove();
    beginTierChange(); // a plain change starts the check ...
    beginTierChange(true); // ... and a release joins it
    await flush();
    expect(document.activeElement).toBe(document.getElementById('h'));
  });

  it('holds no last focused element after a release used it', async () => {
    document.body.innerHTML =
      '<main id="content"><h1 id="h">T</h1><button id="gone">a</button></main>';
    const gone = document.getElementById('gone') as HTMLElement;
    gone.focus();
    gone.remove();
    beginTierChange(true);
    await flush();
    (document.activeElement as HTMLElement).blur();
    expect(document.activeElement).toBe(document.body);
    beginTierChange(true); // nothing recorded now: the heading still takes focus (dialog release)
    await flush();
    const spy = vi.spyOn(document.getElementById('h') as HTMLElement, 'focus');
    (document.activeElement as HTMLElement).blur();
    beginTierChange();
    await flush();
    expect(spy).not.toHaveBeenCalled();
  });
});

describe('focus after a tier change skips inert copies (R-SW-11)', () => {
  it('moves to the data-focus element outside an inert copy', async () => {
    document.body.innerHTML =
      '<main id="content"><h1>Title</h1><div inert><button data-focus="x" id="copy">c</button></div>' +
      '<button data-focus="x" id="old">a</button></main>';
    const old = document.getElementById('old') as HTMLElement;
    old.focus();
    beginTierChange();
    old.removeAttribute('id');
    old.remove();
    const fresh = document.createElement('button');
    fresh.dataset.focus = 'x';
    fresh.id = 'fresh';
    document.getElementById('content')?.append(fresh);
    await flush();
    expect(document.activeElement?.id).toBe('fresh');
  });

  it('falls back to a heading outside an inert copy', async () => {
    document.body.innerHTML =
      '<main id="content"><div inert><h2 id="copy">Copy</h2></div><h2 id="h">Real</h2><button id="old">a</button></main>';
    const old = document.getElementById('old') as HTMLElement;
    old.focus();
    beginTierChange();
    old.remove();
    await flush();
    expect(document.activeElement?.id).toBe('h');
  });
});
