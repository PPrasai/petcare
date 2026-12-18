// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { installStandaloneMenu } from './standalone-menu';

// QA-62 (SPEC-petcare-003 5.9.5, P1-5.2): in the installed app a long-press opens no browser menu,
// except in fields and copyable values. The browser tab is unchanged.
let standalone: boolean;
let uninstall: () => void;
const asked: string[] = [];

beforeEach(() => {
  standalone = true;
  asked.length = 0;
  vi.stubGlobal('matchMedia', (query: string) => {
    asked.push(query);
    return { matches: query === '(display-mode: standalone)' && standalone };
  });
  uninstall = installStandaloneMenu();
  document.body.innerHTML = `
    <main>
      <button id="btn"><span id="btn-child">Save</span><svg id="btn-svg"></svg></button>
      <ul><li class="line" id="row"><b id="row-title">Momo</b></li></ul>
      <img id="img" alt="">
      <input id="input"><textarea id="area"></textarea>
      <code id="code"><b id="code-child">https://x.test/e/t</b></code>
      <span data-copyable id="copy"><i id="copy-child">0123</i><svg id="copy-svg"></svg></span>
      <div contenteditable id="edit"><p id="edit-child">x</p></div>
    </main>`;
});
afterEach(() => {
  uninstall();
  document.body.innerHTML = '';
  vi.unstubAllGlobals();
});

/** True when something called preventDefault() on a contextmenu event at `id`. */
const prevented = (id: string) => {
  const event = new MouseEvent('contextmenu', { bubbles: true, cancelable: true });
  document.getElementById(id)?.dispatchEvent(event);
  return event.defaultPrevented;
};

describe('standalone', () => {
  it.each(['btn', 'btn-child', 'btn-svg', 'row', 'row-title', 'img'])(
    'prevents the menu on #%s',
    (id) => {
      expect(prevented(id)).toBe(true);
    },
  );

  it.each([
    'input',
    'area',
    'code',
    'code-child',
    'copy',
    'copy-child',
    'copy-svg',
    'edit',
    'edit-child',
  ])('leaves the menu on #%s', (id) => {
    expect(prevented(id)).toBe(false);
  });
});

describe('an iPad installed from Safari', () => {
  it('is standalone by navigator.standalone alone, with the desktop user agent (IF-122)', () => {
    standalone = false;
    vi.stubGlobal('navigator', {
      userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Safari/605.1.15',
      maxTouchPoints: 5,
      standalone: true,
    });
    expect(prevented('btn')).toBe(true);
  });
});

describe('a Text node target', () => {
  it('is judged by its parent element', () => {
    const text = document.getElementById('code-child')?.firstChild as Node;
    const inCode = new MouseEvent('contextmenu', { bubbles: true, cancelable: true });
    text.dispatchEvent(inCode);
    expect(inCode.defaultPrevented).toBe(false);
    const label = document.getElementById('btn-child')?.firstChild as Node;
    const inButton = new MouseEvent('contextmenu', { bubbles: true, cancelable: true });
    label.dispatchEvent(inButton);
    expect(inButton.defaultPrevented).toBe(true);
  });
});

describe('the browser tab', () => {
  it('prevents nothing', () => {
    standalone = false;
    for (const id of ['btn', 'row', 'img', 'input', 'code', 'copy'])
      expect(prevented(id)).toBe(false);
  });

  it('decides per event, so it follows the media when it changes', () => {
    standalone = false;
    expect(prevented('btn')).toBe(false);
    standalone = true;
    expect(prevented('btn')).toBe(true);
    standalone = false;
    expect(prevented('btn')).toBe(false);
    expect(asked.every((q) => q === '(display-mode: standalone)')).toBe(true);
  });
});

describe('the listener', () => {
  it('is one capture listener on document, and the uninstall removes it', () => {
    const add = vi.spyOn(document, 'addEventListener');
    const off = installStandaloneMenu();
    const calls = add.mock.calls.filter(([type]) => type === 'contextmenu');
    expect(calls).toHaveLength(1);
    expect(calls[0]?.[2]).toEqual({ capture: true });
    off();
    uninstall();
    expect(prevented('btn')).toBe(false);
  });
});
