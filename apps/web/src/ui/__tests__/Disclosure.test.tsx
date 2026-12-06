// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Disclosure } from '../Disclosure';

afterEach(cleanup);

describe('Disclosure', () => {
  it('the card form keeps one look and the plain form renders as before', () => {
    // Without `card`: today's markup, details.disc > summary with the title text, the hint and the chevron.
    const plain = render(
      <Disclosure title="Archived pets" hint="2 pets" defaultOpen={false}>
        <p>inside</p>
      </Disclosure>,
    );
    const details = plain.container.querySelector('details');
    expect(details?.className).toBe('disc');
    const summary = details?.querySelector('summary');
    expect(summary?.firstChild?.textContent).toBe('Archived pets');
    expect(summary?.querySelector('span')?.textContent).toBe('2 pets');
    expect(summary?.querySelector('svg')).not.toBeNull();
    expect(summary?.querySelector('h2, h3')).toBeNull();
    expect(screen.queryByText('inside')).toBeNull();
    cleanup();

    // With `card`, level 3 and a count: heading, count, chevron; the card class; children only while open.
    const card = render(
      <Disclosure card level={3} title="Last week" count={23} defaultOpen={false}>
        <p>rows</p>
      </Disclosure>,
    );
    const d = card.container.querySelector('details');
    expect(d?.classList.contains('disc')).toBe(true);
    expect(d?.classList.contains('dcard')).toBe(true);
    const s = d?.querySelector('summary');
    const kids = [...(s?.children ?? [])];
    expect(kids[0]?.tagName).toBe('H3');
    expect(kids[0]?.textContent).toBe('Last week');
    expect(kids[1]?.textContent).toBe('· 23');
    expect(kids[2]?.tagName.toLowerCase()).toBe('svg');
    expect(screen.queryByText('rows')).toBeNull();
    cleanup();

    // Controlled: the element follows `open` and reports each toggle.
    const onOpenChange = vi.fn();
    const view = render(
      <Disclosure card level={3} title="Today" count={2} open={false} onOpenChange={onOpenChange}>
        <p>rows</p>
      </Disclosure>,
    );
    const el = view.container.querySelector('details') as HTMLDetailsElement;
    expect(el.open).toBe(false);
    el.open = true;
    fireEvent(el, new Event('toggle'));
    expect(onOpenChange).toHaveBeenCalledWith(true);
    // The prop still rules: with open={false} the children stay out.
    expect(screen.queryByText('rows')).toBeNull();
    view.rerender(
      <Disclosure card level={3} title="Today" count={2} open onOpenChange={onOpenChange}>
        <p>rows</p>
      </Disclosure>,
    );
    expect((view.container.querySelector('details') as HTMLDetailsElement).open).toBe(true);
    expect(screen.getByText('rows')).toBeTruthy();
  });
});
