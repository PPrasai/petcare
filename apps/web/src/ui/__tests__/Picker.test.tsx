// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Picker, panelSpot } from '../Picker';
import type { PickerProps } from '../Picker';

// SPEC-petcare-004 5.7.4 and SPEC-petcare-003 5.10.3 S2-1..S2-3, S2-12; 5.10.4 S3-1; 5.10.6 S5-3.
// jsdom has no popover API; this stands in for it.
beforeEach(() => {
  HTMLElement.prototype.showPopover = function showPopover() {
    this.setAttribute('data-popover-open', '');
    this.style.display = 'block'; // jsdom hides [popover] until it is shown
  };
  HTMLElement.prototype.hidePopover = function hidePopover() {
    this.removeAttribute('data-popover-open');
    this.style.display = '';
  };
  vi.useFakeTimers({ shouldAdvanceTime: false });
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const vets = [
  { value: 'a', label: 'Dr Shah', detail: 'Vet' },
  { value: 'b', label: 'Dr Éclair', keywords: 'dentist' },
  { value: 'c', label: 'Ana Shaw' },
];

type Props = Omit<PickerProps, 'value' | 'onChange'> & {
  value?: PickerProps['value'];
  onChange?: PickerProps['onChange'];
};

/** A controlled picker: keeps the value, reports every change to `spy`. */
function Harness({ value, onChange, ...rest }: Props) {
  const [v, setV] = useState<PickerProps['value']>(value ?? (rest.multiple ? [] : null));
  return (
    <div>
      <Picker
        {...rest}
        value={v}
        onChange={(next) => {
          setV(next);
          onChange?.(next);
        }}
      />
    </div>
  );
}

const base: Props = { label: 'Given by', options: vets, emptyText: 'No contacts yet.' };
const trigger = () => document.querySelector('button.pick') as HTMLButtonElement;
const open = () => fireEvent.click(trigger());
const search = () => screen.getByRole('combobox');
const key = (k: string) => fireEvent.keyDown(search(), { key: k });
const optionNames = () => screen.getAllByRole('option').map((o) => o.textContent);
const live = () => document.querySelector('.pickpolite') as HTMLElement;

describe('Picker, single', () => {
  it('opens on click, names the trigger by its label and value, and focuses the search', () => {
    render(<Harness {...base} value="a" focusKey="f1:vet" />);
    const t = trigger();
    expect(t.className).toContain('pick');
    expect(t.getAttribute('aria-haspopup')).toBe('dialog');
    expect(t.getAttribute('aria-expanded')).toBe('false');
    expect(t.getAttribute('data-picker-trigger')).toBe('f1:vet');
    expect(t.getAttribute('aria-labelledby')?.split(' ')).toHaveLength(2);
    expect(
      t
        .getAttribute('aria-labelledby')
        ?.split(' ')
        .every((id) => document.getElementById(id)),
    ).toBe(true);
    expect(screen.getByRole('button', { name: 'Given by Dr Shah' })).toBe(t);
    open();
    expect(t.getAttribute('aria-expanded')).toBe('true');
    expect(document.activeElement).toBe(search());
    expect(search().getAttribute('aria-label')).toBe('Search Given by');
    expect(search().getAttribute('placeholder')).toBe('Search');
  });

  it('follows the S2-1 keyboard table: arrows, Home/End, Enter chooses and closes, focus to the trigger', () => {
    const onChange = vi.fn();
    render(<Harness {...base} noneLabel="Not set" onChange={onChange} />);
    open();
    expect(optionNames()[0]).toBe('Not set');
    key('ArrowDown');
    expect(search().getAttribute('aria-activedescendant')).toBe(
      screen.getAllByRole('option')[1]?.id,
    );
    key('End');
    expect(search().getAttribute('aria-activedescendant')).toBe(
      screen.getAllByRole('option').at(-1)?.id,
    );
    key('Home');
    expect(search().getAttribute('aria-activedescendant')).toBe(
      screen.getAllByRole('option')[0]?.id,
    );
    key('ArrowDown');
    key('ArrowDown');
    key('Enter');
    expect(onChange).toHaveBeenCalledWith('b');
    expect(screen.queryByRole('combobox')).toBeNull();
    expect(document.activeElement).toBe(trigger());
    expect(trigger().getAttribute('aria-expanded')).toBe('false');
  });

  it('Escape closes only the panel, keeps the old value, and is not allowed to reach the form dialog', () => {
    const onChange = vi.fn();
    const outer = vi.fn();
    render(
      // eslint-disable-next-line jsx-a11y/no-static-element-interactions
      <div onKeyDown={outer}>
        <Harness {...base} value="c" onChange={onChange} />
      </div>,
    );
    open();
    const ev = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true });
    act(() => {
      search().dispatchEvent(ev);
    });
    expect(ev.defaultPrevented).toBe(true);
    expect(outer).not.toHaveBeenCalled();
    expect(screen.queryByRole('combobox')).toBeNull();
    expect(onChange).not.toHaveBeenCalled();
    expect(trigger().textContent).toContain('Ana Shaw');
    expect(document.activeElement).toBe(trigger());
  });

  it('Tab closes the panel and leaves the default so focus moves on', () => {
    render(<Harness {...base} />);
    open();
    const ev = new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true });
    act(() => {
      search().dispatchEvent(ev);
    });
    expect(ev.defaultPrevented).toBe(false);
    expect(screen.queryByRole('combobox')).toBeNull();
  });

  it('filters while typing: case, diacritics, label, detail and keywords; prefix matches first', () => {
    render(<Harness {...base} />);
    open();
    fireEvent.change(search(), { target: { value: 'ECLAIR' } });
    expect(optionNames()).toEqual(['Dr Éclair']);
    fireEvent.change(search(), { target: { value: 'dentist' } });
    expect(optionNames()).toEqual(['Dr Éclair']);
    fireEvent.change(search(), { target: { value: 'vet' } });
    expect(optionNames()).toEqual(['Dr ShahVet']);
    fireEvent.change(search(), { target: { value: 'ana' } });
    expect(optionNames()).toEqual(['Ana Shaw']);
    fireEvent.change(search(), { target: { value: 'a s' } });
    expect(optionNames()).toEqual(['Ana Shaw']);
    fireEvent.change(search(), { target: { value: 'dr' } });
    expect(optionNames()).toEqual(['Dr ShahVet', 'Dr Éclair']);
    fireEvent.change(search(), { target: { value: 'zzz' } });
    expect(screen.queryAllByRole('option')).toHaveLength(0);
    expect(document.querySelector('p.pickmsg')?.textContent).toBe('No match for “zzz”.');
  });

  it('announces the result count once, 400 ms after typing, and never the user’s own pick', () => {
    render(<Harness {...base} />);
    open();
    fireEvent.change(search(), { target: { value: 'sha' } });
    expect(live().textContent).toBe('');
    act(() => {
      vi.advanceTimersByTime(399);
    });
    expect(live().textContent).toBe('');
    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(live().textContent).toBe('2 results');
    fireEvent.change(search(), { target: { value: 'ecl' } });
    act(() => {
      vi.advanceTimersByTime(400);
    });
    expect(live().textContent).toBe('1 result');
    fireEvent.click(screen.getByRole('option', { name: /Dr Éclair/ }));
    act(() => {
      vi.advanceTimersByTime(1000);
    });
    // the panel closed with the pick: the region is cleared and nothing new is announced
    expect(live().textContent).toBe('');
  });

  it('shows the empty text with no options, the loading text while loading, and keeps the stored value', () => {
    const { unmount } = render(<Harness {...base} options={[]} />);
    open();
    expect(document.querySelector('p.pickmsg')?.textContent).toBe('No contacts yet.');
    unmount();
    render(<Harness {...base} options={[]} loading value="a" displayValue="Dr Shah" />);
    expect(trigger().textContent).toContain('Dr Shah');
    open();
    expect(document.querySelector('p.pickmsg')?.textContent).toBe('Loading…');
  });

  it('shows displayValue for a value that is not an option, and the none label for none', () => {
    const { unmount } = render(
      <Harness {...base} value="typed" displayValue="Amoxicillin" noneLabel="Not set" />,
    );
    expect(trigger().textContent).toContain('Amoxicillin');
    unmount();
    render(<Harness {...base} value={null} noneLabel="Not set" />);
    expect(trigger().textContent).toContain('Not set');
    open();
    fireEvent.click(screen.getByRole('option', { name: /Dr Shah/ }));
    expect(trigger().textContent).toContain('Dr Shah');
    open();
    fireEvent.click(screen.getByRole('option', { name: 'Not set' }));
    expect(trigger().textContent).toContain('Not set');
  });

  it('runs an add action after closing the panel, with the query; Enter and click both work', () => {
    const order: string[] = [];
    const onAdd = vi.fn((q: string) => {
      order.push(
        `add:${q}:${document.querySelector('.pickpanel[data-popover-open]') ? 'open' : 'closed'}`,
      );
    });
    render(<Harness {...base} addNew={[{ thing: 'vet', onAdd }]} />);
    open();
    const row = () => document.querySelector<HTMLElement>('[data-action="add"]');
    expect(row()?.textContent).toBe('+ Add new vet');
    fireEvent.change(search(), { target: { value: 'Dr Shah' } });
    expect(row()?.textContent).toBe('+ Add new vet “Dr Shah”');
    key('End');
    expect(search().getAttribute('aria-activedescendant')).toBe(row()?.id);
    key('Enter');
    expect(order).toEqual(['add:Dr Shah:closed']);
    open();
    fireEvent.click(row() as HTMLElement);
    expect(onAdd).toHaveBeenCalledTimes(2);
    expect(onAdd).toHaveBeenLastCalledWith('');
  });

  it('runs an extra action with the query', () => {
    const run = vi.fn();
    render(<Harness {...base} extraActions={[{ label: (q) => `Use “${q}”`, run }]} />);
    open();
    fireEvent.change(search(), { target: { value: 'Amox' } });
    const row = document.querySelector<HTMLElement>('[data-action="add"]');
    expect(row?.textContent).toBe('Use “Amox”');
    key('End');
    key('Enter');
    expect(run).toHaveBeenCalledWith('Amox');
  });

  it('closes on a pointerdown outside the panel and its trigger, not inside', () => {
    render(
      <div>
        <button type="button">elsewhere</button>
        <Harness {...base} />
      </div>,
    );
    open();
    fireEvent.pointerDown(search());
    expect(screen.queryByRole('combobox')).not.toBeNull();
    fireEvent.pointerDown(trigger());
    expect(screen.queryByRole('combobox')).not.toBeNull();
    fireEvent.pointerDown(screen.getByRole('button', { name: 'elsewhere' }));
    expect(screen.queryByRole('combobox')).toBeNull();
  });

  it('keeps the query and the active option when the width crosses 860 px while open', () => {
    render(<Harness {...base} />);
    open();
    fireEvent.change(search(), { target: { value: 'sha' } });
    key('ArrowDown');
    const active = search().getAttribute('aria-activedescendant');
    const node = search();
    act(() => {
      window.dispatchEvent(new Event('resize'));
    });
    expect(search()).toBe(node);
    expect((search() as HTMLInputElement).value).toBe('sha');
    expect(search().getAttribute('aria-activedescendant')).toBe(active);
  });

  it('follows visualViewport.height with --vvh while open, and removes it on close (S2-3)', () => {
    const listeners = new Set<() => void>();
    const vv = {
      height: 500,
      addEventListener: (_: string, f: () => void) => listeners.add(f),
      removeEventListener: (_: string, f: () => void) => listeners.delete(f),
    };
    vi.stubGlobal('visualViewport', vv);
    render(<Harness {...base} />);
    const root = document.documentElement;
    expect(root.style.getPropertyValue('--vvh')).toBe('');
    open();
    expect(root.style.getPropertyValue('--vvh')).toBe('500px');
    vv.height = 320;
    act(() => {
      listeners.forEach((f) => f());
    });
    expect(root.style.getPropertyValue('--vvh')).toBe('320px');
    key('Escape');
    expect(root.style.getPropertyValue('--vvh')).toBe('');
    expect(listeners.size).toBe(0);
    vi.unstubAllGlobals();
  });

  it('shows an error beside the trigger and marks the trigger invalid (S2-12)', () => {
    render(<Harness {...base} error="Choose who gave it." />);
    const t = trigger();
    expect(t.getAttribute('aria-invalid')).toBe('true');
    const err = screen.getByText('Choose who gave it.');
    expect(err.className).toBe('err');
    expect(t.getAttribute('aria-describedby')).toBe(err.id);
    const form = document.body;
    expect(form.querySelector<HTMLElement>('[aria-invalid="true"]')).toBe(t);
  });

  it('puts options into groups per the grouped listbox pattern', () => {
    render(
      <Harness
        {...base}
        groups={[
          { id: 'g1', label: 'Vets' },
          { id: 'g2', label: 'Others' },
        ]}
        options={[
          { value: 'a', label: 'Dr Shah', group: 'g1' },
          { value: 'c', label: 'Ana Shaw', group: 'g2' },
        ]}
      />,
    );
    open();
    const groups = screen.getAllByRole('group');
    expect(groups.map((g) => g.tagName)).toEqual(['UL', 'UL']);
    expect(within(groups[0] as HTMLElement).getByRole('option').textContent).toBe('Dr Shah');
  });
});

describe('Picker, S2 review fixes (REVIEW_PR2B_S2 F1, F2, F6, F7)', () => {
  it('F1: while a query is typed the first match is active, and Enter picks it', () => {
    const onChange = vi.fn();
    render(<Harness {...base} noneLabel="Not set" value="b" onChange={onChange} />);
    open();
    fireEvent.change(search(), { target: { value: 'sha' } });
    expect(optionNames()).not.toContain('Not set');
    expect(search().getAttribute('aria-activedescendant')).toBe(
      screen.getAllByRole('option')[0]?.id,
    );
    expect(
      document.getElementById(search().getAttribute('aria-activedescendant') ?? '')?.textContent,
    ).toContain('Dr Shah');
    key('Enter');
    expect(onChange).toHaveBeenCalledWith('a');
  });

  it('F1: with no match, Enter runs + Add new with the query and does not clear the field', () => {
    const onChange = vi.fn();
    const onAdd = vi.fn();
    render(
      <Harness
        {...base}
        noneLabel="Not set"
        value="b"
        onChange={onChange}
        addNew={[{ thing: 'vet', onAdd }]}
      />,
    );
    open();
    fireEvent.change(search(), { target: { value: 'zzz' } });
    expect(screen.queryByRole('option', { name: 'Not set' })).toBeNull();
    expect(
      document.getElementById(search().getAttribute('aria-activedescendant') ?? '')?.textContent,
    ).toBe('+ Add new vet “zzz”');
    key('Enter');
    expect(onAdd).toHaveBeenCalledWith('zzz');
    expect(onChange).not.toHaveBeenCalled();
  });

  it('F1: the none row is back when the query is cleared, and type then Escape keeps the value', () => {
    const onChange = vi.fn();
    render(<Harness {...base} noneLabel="Not set" value="b" onChange={onChange} />);
    open();
    fireEvent.change(search(), { target: { value: 'sha' } });
    fireEvent.change(search(), { target: { value: '' } });
    expect(optionNames()[0]).toBe('Not set');
    fireEvent.change(search(), { target: { value: 'sha' } });
    key('Escape');
    expect(onChange).not.toHaveBeenCalled();
    expect(trigger().textContent).toContain('Dr Éclair');
  });

  it('F2: a pointerdown on the panel element itself, outside its box (the scrim), closes it', () => {
    render(<Harness {...base} />);
    open();
    const panel = document.querySelector('.pickpanel') as HTMLElement;
    panel.getBoundingClientRect = () =>
      ({ left: 0, right: 390, top: 300, bottom: 844, width: 390, height: 544 }) as DOMRect;
    fireEvent.pointerDown(panel, { clientX: 100, clientY: 350 });
    expect(screen.queryByRole('combobox')).not.toBeNull();
    fireEvent.pointerDown(panel, { clientX: 195, clientY: 80 });
    expect(screen.queryByRole('combobox')).toBeNull();
    expect(document.activeElement).toBe(trigger());
  });

  it('F2: a scrim press closes the panel only; the click after it never reaches the sheet', () => {
    const sheetSaw = vi.fn();
    render(
      <dialog open>
        <Harness {...base} />
      </dialog>,
    );
    // the sheet's own backdrop handlers (native, as the lint rules forbid them on a bare dialog)
    const sheet = document.querySelector('dialog') as HTMLElement;
    sheet.addEventListener('pointerdown', sheetSaw);
    sheet.addEventListener('click', sheetSaw);
    open();
    sheetSaw.mockClear();
    const panel = document.querySelector('.pickpanel') as HTMLElement;
    panel.getBoundingClientRect = () =>
      ({ left: 0, right: 390, top: 300, bottom: 844, width: 390, height: 544 }) as DOMRect;
    fireEvent.pointerDown(panel, { clientX: 195, clientY: 80 });
    expect(screen.queryByRole('combobox')).toBeNull();
    fireEvent.click(document.querySelector('dialog') as HTMLElement);
    expect(sheetSaw).not.toHaveBeenCalled();
    // a later, ordinary click is not swallowed
    fireEvent.click(document.querySelector('dialog') as HTMLElement);
    expect(sheetSaw).toHaveBeenCalledTimes(1);
  });

  it('F2: a press that lands on the sheet dialog itself closes the panel and not the sheet', () => {
    const sheetSaw = vi.fn();
    render(
      <dialog open>
        <Harness {...base} />
      </dialog>,
    );
    // the sheet's own backdrop handlers (native, as the lint rules forbid them on a bare dialog)
    const sheet = document.querySelector('dialog') as HTMLElement;
    sheet.addEventListener('pointerdown', sheetSaw);
    sheet.addEventListener('click', sheetSaw);
    open();
    sheetSaw.mockClear();
    const dialog = document.querySelector('dialog') as HTMLElement;
    fireEvent.pointerDown(dialog, { clientX: 195, clientY: 80 });
    expect(screen.queryByRole('combobox')).toBeNull();
    // the press's mousedown must not take focus off the trigger
    expect(fireEvent.mouseDown(dialog)).toBe(false);
    fireEvent.click(dialog);
    expect(document.activeElement).toBe(trigger());
    expect(sheetSaw).not.toHaveBeenCalled();
  });

  it('F6: the same result count is announced again, and the region is cleared on close', () => {
    render(<Harness {...base} />);
    open();
    const settle = () =>
      act(() => {
        vi.advanceTimersByTime(400);
      });
    fireEvent.change(search(), { target: { value: 'sha' } });
    settle();
    expect(live().textContent).toBe('2 results');
    fireEvent.change(search(), { target: { value: 'sh' } });
    settle();
    expect(live().textContent).toBe('');
    act(() => {
      vi.advanceTimersByTime(60);
    });
    expect(live().textContent).toBe('2 results');
    key('Escape');
    expect(live().textContent).toBe('');
  });

  it('F7: a mouse press on an option does not take focus off the search box', () => {
    render(<Harness {...base} multiple />);
    open();
    const row = screen.getAllByRole('option')[0] as HTMLElement;
    const notPrevented = fireEvent.mouseDown(row);
    expect(notPrevented).toBe(false);
  });
});

describe('Picker, multi', () => {
  const multi: Props = { ...base, multiple: true };

  it('keeps the panel open on Enter, toggles, and shows Choose / Add or remove', () => {
    const onChange = vi.fn();
    render(<Harness {...multi} onChange={onChange} />);
    expect(trigger().textContent).toContain('Choose');
    open();
    key('ArrowDown');
    key('Enter');
    expect(onChange).toHaveBeenLastCalledWith(['b']);
    expect(screen.queryByRole('combobox')).not.toBeNull();
    expect(screen.getAllByRole('option')[1]?.getAttribute('aria-selected')).toBe('true');
    key('Enter');
    expect(onChange).toHaveBeenLastCalledWith([]);
    key('Enter');
    key('Escape');
    expect(screen.queryByRole('combobox')).toBeNull();
    expect(trigger().textContent).toContain('Add or remove');
  });

  it('renders chips in option order and removing one moves focus to the next chip, else the previous, else the trigger', () => {
    render(<Harness {...multi} value={['c', 'a', 'b']} />);
    const chips = () => document.querySelectorAll('ul.pickchips > li.pickchip');
    expect([...chips()].map((c) => c.firstChild?.textContent)).toEqual([
      'Dr Shah',
      'Dr Éclair',
      'Ana Shaw',
    ]);
    const remove = (name: string) => screen.getByRole('button', { name: `Remove ${name}` });
    expect(remove('Dr Shah').className).toContain('pickx');
    fireEvent.click(remove('Dr Shah'));
    expect(document.activeElement).toBe(remove('Dr Éclair'));
    fireEvent.click(remove('Ana Shaw'));
    expect(document.activeElement).toBe(remove('Dr Éclair'));
    fireEvent.click(remove('Dr Éclair'));
    expect(document.activeElement).toBe(trigger());
    expect(document.querySelector('ul.pickchips')).toBeNull();
  });

  it('puts the Done button in the header and closes with it', () => {
    render(<Harness {...multi} />);
    open();
    const done = screen.getByRole('button', { name: 'Done' });
    fireEvent.click(done);
    expect(screen.queryByRole('combobox')).toBeNull();
    expect(document.activeElement).toBe(trigger());
  });
});

describe('Picker, S2-2', () => {
  it('S2-2: roles, states and markup match the picker table, with no nested interactive element and no nesting warning', () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    render(
      <Harness
        label="For"
        multiple
        value={['a', 's1']}
        emptyText="No issues, conditions or symptoms yet."
        groups={[
          { id: 'cond', label: 'Issues and conditions' },
          { id: 'sym', label: 'Symptoms' },
        ]}
        options={[
          { value: 'a', label: 'Limp', group: 'cond' },
          { value: 'b', label: 'Ear infection', group: 'cond' },
          { value: 's1', label: 'Scratching', detail: '1 Dec', group: 'sym' },
          { value: 's2', label: 'Sneezing', group: 'sym' },
        ]}
        addNew={[
          { thing: 'issue', onAdd: () => {} },
          { thing: 'symptom', onAdd: () => {} },
        ]}
      />,
    );
    const t = screen.getByRole('button', { name: /^For/ });
    // chips are siblings of the trigger, never inside it
    const chips = document.querySelector('ul.pickchips') as HTMLElement;
    expect(chips.getAttribute('aria-labelledby')).toBeTruthy();
    expect(t.querySelector('button, a, input, [role="button"]')).toBeNull();
    expect(chips.querySelectorAll('button.pickx')).toHaveLength(2);
    for (const x of chips.querySelectorAll('button')) expect(t.contains(x)).toBe(false);
    expect(t.parentElement).toBe(chips.parentElement);

    fireEvent.click(t);
    const box = search();
    expect(box.getAttribute('type')).toBe('search');
    expect(box.getAttribute('aria-expanded')).toBe('true');
    expect(box.getAttribute('aria-autocomplete')).toBe('list');
    const listboxes = screen.getAllByRole('listbox');
    expect(listboxes).toHaveLength(1);
    const lb = listboxes[0] as HTMLElement;
    expect(lb.tagName).toBe('DIV');
    expect(box.getAttribute('aria-controls')).toBe(lb.id);
    expect(lb.getAttribute('aria-multiselectable')).toBe('true');
    expect(lb.getAttribute('aria-labelledby')).toBeTruthy();
    expect(box.getAttribute('aria-activedescendant')).toBe(screen.getAllByRole('option')[0]?.id);

    // groups: ul[role=group] named by their li[role=presentation] heading
    const groups = [...lb.children].filter((c) => c.getAttribute('role') === 'group');
    expect(groups).toHaveLength(2);
    for (const g of groups) {
      expect(g.tagName).toBe('UL');
      const head = g.firstElementChild as HTMLElement;
      expect(head.tagName).toBe('LI');
      expect(head.getAttribute('role')).toBe('presentation');
      expect(head.className).toContain('pickgrp');
      expect(g.getAttribute('aria-labelledby')).toBe(head.id);
      for (const o of [...g.children].slice(1)) {
        expect(o.tagName).toBe('LI');
        expect(o.getAttribute('role')).toBe('option');
        expect(o.className).toContain('pickopt');
        expect(['true', 'false']).toContain(o.getAttribute('aria-selected'));
      }
    }
    expect(groups[1]?.children[1]?.querySelector('span.muted')?.textContent).toBe('1 Dec');
    expect(groups[0]?.children[1]?.getAttribute('aria-selected')).toBe('true');
    expect(groups[0]?.children[2]?.getAttribute('aria-selected')).toBe('false');

    // action options: outside the groups, no aria-selected
    const actions = [...lb.children].filter((c) => c.getAttribute('data-action') === 'add');
    expect(actions.map((a) => a.textContent)).toEqual(['+ Add new issue', '+ Add new symptom']);
    for (const a of actions) {
      expect(a.getAttribute('role')).toBe('option');
      expect(a.hasAttribute('aria-selected')).toBe(false);
      expect(a.className).toContain('pickadd');
      expect(a.closest('ul')).toBeNull();
    }

    // no li inside an li
    expect(document.querySelectorAll('li li')).toHaveLength(0);

    // the result count reaches the polite region; the user's own pick does not
    fireEvent.change(box, { target: { value: 's' } });
    act(() => {
      vi.advanceTimersByTime(400);
    });
    const region = document.querySelector('[role="status"][aria-live="polite"]');
    expect(region?.textContent).toMatch(/^\d+ results?$/);
    const before = region?.textContent;
    fireEvent.click(screen.getByRole('option', { name: /Sneezing/ }));
    act(() => {
      vi.advanceTimersByTime(1000);
    });
    expect(region?.textContent).toBe(before);

    const nesting = errors.mock.calls.filter((c) => String(c[0]).includes('validateDOMNesting'));
    expect(nesting).toEqual([]);
    expect(errors).not.toHaveBeenCalled();
  });
});

describe('Picker, S3-1', () => {
  it('S3-1: at the cap of 50 the rest is disabled and the limit is announced once', () => {
    const options = Array.from({ length: 51 }, (_, i) => ({
      value: `s${i}`,
      label: `Symptom ${String(i).padStart(2, '0')}`,
    }));
    const selected = options.slice(0, 50).map((o) => o.value);
    const onChange = vi.fn();
    const onAdd = vi.fn();
    render(
      <Harness
        label="For"
        multiple
        max={50}
        options={options}
        value={selected}
        emptyText="None"
        addNew={[{ thing: 'symptom', onAdd }]}
        onChange={onChange}
      />,
    );
    const polite = live();
    const mutations = new MutationObserver(() => {});
    mutations.observe(polite, { childList: true, characterData: true, subtree: true });
    open();
    const text = 'You can pick up to 50.';
    const last = screen.getByRole('option', { name: 'Symptom 50' });
    const add = document.querySelector<HTMLElement>('[data-action="add"]') as HTMLElement;
    expect(last.getAttribute('aria-disabled')).toBe('true');
    expect(add.getAttribute('aria-disabled')).toBe('true');
    expect(
      screen.getByRole('option', { name: 'Symptom 00' }).getAttribute('aria-disabled'),
    ).not.toBe('true');
    expect(document.querySelector('p.pickmsg')?.textContent).toBe(text);
    expect(polite.textContent).toBe(text);

    // toggle attempts change nothing and do not announce again
    fireEvent.click(last);
    fireEvent.click(add);
    expect(onChange).not.toHaveBeenCalled();
    expect(onAdd).not.toHaveBeenCalled();
    fireEvent.change(search(), { target: { value: 'Symptom 50' } });
    key('ArrowDown');
    key('Enter');
    expect(onChange).not.toHaveBeenCalled();
    expect(screen.queryByRole('combobox')).not.toBeNull();
    expect(polite.textContent).toBe(text);
    expect(mutations.takeRecords()).toHaveLength(1);
    mutations.disconnect();

    // unselect one: it is enabled again
    fireEvent.change(search(), { target: { value: '' } });
    fireEvent.click(screen.getByRole('option', { name: 'Symptom 00' }));
    expect(onChange).toHaveBeenCalledTimes(1);
    expect((onChange.mock.calls[0]?.[0] as string[]).length).toBe(49);
    expect(
      screen.getByRole('option', { name: 'Symptom 50' }).hasAttribute('aria-disabled') &&
        screen.getByRole('option', { name: 'Symptom 50' }).getAttribute('aria-disabled'),
    ).not.toBe('true');
    expect(
      document.querySelector<HTMLElement>('[data-action="add"]')?.getAttribute('aria-disabled'),
    ).not.toBe('true');
    expect(document.querySelector('p.pickmsg')).toBeNull();
  });

  it('applies the cap per group', () => {
    const options = [
      ...Array.from({ length: 3 }, (_, i) => ({ value: `c${i}`, label: `Cond ${i}`, group: 'c' })),
      ...Array.from({ length: 3 }, (_, i) => ({ value: `s${i}`, label: `Sym ${i}`, group: 's' })),
    ];
    render(
      <Harness
        label="For"
        multiple
        max={2}
        groups={[
          { id: 'c', label: 'Conditions' },
          { id: 's', label: 'Symptoms' },
        ]}
        options={options}
        value={['c0', 'c1']}
        emptyText="None"
      />,
    );
    open();
    expect(screen.getByRole('option', { name: 'Cond 2' }).getAttribute('aria-disabled')).toBe(
      'true',
    );
    expect(screen.getByRole('option', { name: 'Sym 0' }).getAttribute('aria-disabled')).not.toBe(
      'true',
    );
  });
});

describe('Picker, S5-3', () => {
  it('S5-3: an unknown stored value shows as Other, is kept until another is picked, and never crashes', () => {
    const onChange = vi.fn();
    render(<Harness {...base} value="legacy-role" onChange={onChange} />);
    expect(trigger().textContent).toContain('Other');
    expect(screen.getByRole('button', { name: 'Given by Other' })).toBe(trigger());
    open();
    key('ArrowDown');
    key('Escape');
    open();
    fireEvent.pointerDown(document.body);
    expect(onChange).not.toHaveBeenCalled();
    expect(trigger().textContent).toContain('Other');
    open();
    fireEvent.click(screen.getByRole('option', { name: /Ana Shaw/ }));
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange).toHaveBeenCalledWith('c');
    expect(trigger().textContent).toContain('Ana Shaw');
  });

  it('keeps unknown ids of a multi value without crashing', () => {
    const onChange = vi.fn();
    render(<Harness {...base} multiple value={['gone', 'a']} onChange={onChange} />);
    expect(document.querySelectorAll('li.pickchip')).toHaveLength(1);
    open();
    expect(onChange).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('option', { name: /Ana Shaw/ }));
    expect(onChange).toHaveBeenCalledWith(['gone', 'a', 'c']);
  });
});

describe('panelSpot (the panel lies inside the viewport from 860 px)', () => {
  it('goes below when the whole panel fits there', () => {
    expect(panelSpot(100, 140, 900)).toEqual({ side: 'below', maxHeight: 320 });
  });
  it('goes above when there is less than 200 px below (SPEC 5.7.4)', () => {
    const spot = panelSpot(600, 640, 844);
    expect(spot.side).toBe('above');
    expect(spot.maxHeight).toBe(320);
  });
  it('clamps the height to the room on the larger side', () => {
    // 248 px below is at least 200, so the SPEC rule keeps the panel below, clamped to the room.
    expect(panelSpot(300, 340, 600)).toEqual({ side: 'below', maxHeight: 248 });
    expect(panelSpot(300, 420, 600)).toEqual({ side: 'above', maxHeight: 288 });
    expect(panelSpot(40, 80, 400)).toEqual({ side: 'below', maxHeight: 308 });
  });
  it('never returns a panel taller than the space it was given', () => {
    for (const [top, bottom, vh] of [
      [500, 540, 844],
      [700, 740, 844],
      [10, 50, 300],
    ] as const) {
      const spot = panelSpot(top, bottom, vh);
      const room = spot.side === 'below' ? vh - bottom - 12 : top - 12;
      expect(spot.maxHeight).toBeLessThanOrEqual(Math.max(120, room));
    }
  });
});

describe('Picker exit hold (SPEC-petcare-003 5.12.2, F-03)', () => {
  const never = () => new Promise<void>(() => undefined);
  const fake = (finished: Promise<unknown>) => ({
    effect: { getComputedTiming: () => ({ endTime: 160 }) },
    finished,
  });
  afterEach(() => {
    Reflect.deleteProperty(HTMLElement.prototype, 'getAnimations');
    vi.unstubAllGlobals();
  });

  it('keeps the panel content, inert and hidden, while the exit runs, then drops it', async () => {
    let settle: () => void = () => undefined;
    let pending = true;
    Object.defineProperty(HTMLElement.prototype, 'getAnimations', {
      configurable: true,
      value: () =>
        pending
          ? [
              fake(
                new Promise<void>((resolve) => {
                  settle = resolve;
                }),
              ),
            ]
          : [],
    });
    render(<Harness {...base} />);
    open();
    fireEvent.change(search(), { target: { value: 'sha' } });
    const panel = document.querySelector('.pickpanel') as HTMLElement;
    key('Escape');
    expect(panel.querySelectorAll('[role="option"]').length).toBe(2);
    expect((panel.querySelector('input') as HTMLInputElement).value).toBe('sha');
    expect(panel.hasAttribute('inert')).toBe(true);
    expect(panel.getAttribute('aria-hidden')).toBe('true');
    await act(async () => {
      pending = false;
      settle();
    });
    expect(panel.querySelector('[role="option"]')).toBeNull();
    expect(panel.hasAttribute('inert')).toBe(true);
    // Opened again: the query is empty and the panel is reachable.
    open();
    expect((search() as HTMLInputElement).value).toBe('');
    expect(panel.hasAttribute('inert')).toBe(false);
  });

  it('a cancelled exit transition whose replacement still runs does not drop the content', async () => {
    let cancel: (reason: unknown) => void = () => undefined;
    let settle: () => void = () => undefined;
    const first = fake(
      new Promise<void>((_, no) => {
        cancel = no;
      }),
    );
    const second = fake(
      new Promise<void>((resolve) => {
        settle = resolve;
      }),
    );
    let animations: unknown[] = [first];
    Object.defineProperty(HTMLElement.prototype, 'getAnimations', {
      configurable: true,
      value: () => animations,
    });
    render(<Harness {...base} />);
    open();
    const panel = document.querySelector('.pickpanel') as HTMLElement;
    key('Escape');
    await act(async () => {
      animations = [second];
      cancel(new DOMException('The animation was cancelled', 'AbortError'));
    });
    expect(panel.querySelectorAll('[role="option"]').length).toBe(3);
    await act(async () => {
      animations = [];
      settle();
    });
    expect(panel.querySelector('[role="option"]')).toBeNull();
  });

  it('with no animation yet when it closes, the exit is read again on the next frame', async () => {
    const frames: FrameRequestCallback[] = [];
    vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => frames.push(cb));
    vi.stubGlobal('cancelAnimationFrame', () => undefined);
    let animations: unknown[] = [];
    Object.defineProperty(HTMLElement.prototype, 'getAnimations', {
      configurable: true,
      value: () => animations,
    });
    render(<Harness {...base} />);
    open();
    const panel = document.querySelector('.pickpanel') as HTMLElement;
    key('Escape');
    expect(panel.querySelectorAll('[role="option"]').length).toBe(3);
    let settle: () => void = () => undefined;
    await act(async () => {
      animations = [
        fake(
          new Promise<void>((resolve) => {
            settle = resolve;
          }),
        ),
      ];
      frames.splice(0).forEach((frame) => frame(0));
    });
    expect(panel.querySelectorAll('[role="option"]').length).toBe(3);
    await act(async () => {
      animations = [];
      settle();
    });
    expect(panel.querySelector('[role="option"]')).toBeNull();
  });

  it('keeps nothing under reduced motion', () => {
    vi.stubGlobal('matchMedia', (query: string) => ({
      matches: query.includes('reduce'),
      media: query,
      addEventListener: () => {},
      removeEventListener: () => {},
    }));
    Object.defineProperty(HTMLElement.prototype, 'getAnimations', {
      configurable: true,
      value: () => [fake(never())],
    });
    render(<Harness {...base} />);
    open();
    const panel = document.querySelector('.pickpanel') as HTMLElement;
    key('Escape');
    expect(panel.querySelector('[role="option"]')).toBeNull();
  });
});
