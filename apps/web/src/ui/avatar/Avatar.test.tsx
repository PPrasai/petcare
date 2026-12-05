// @vitest-environment jsdom
import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { Avatar } from './Avatar';

afterEach(cleanup);

const base = { petId: 'p1', species: 'dog' };

// QA-52 (b), SPEC-petcare-003 5.7.1: the lost flag of the avatar.
describe('Avatar lost flag', () => {
  it('draws no flag by default', () => {
    const { container } = render(<Avatar {...base} size={56} />);
    expect(container.querySelector('.avwrap.lost')).toBeNull();
    expect(container.querySelector('.avtag')).toBeNull();
    expect(container.textContent).toBe('');
  });

  it('adds the lost class, the LOST tag (hidden from readers) and the hidden text from 44 px', () => {
    const { container } = render(<Avatar {...base} size={44} lost />);
    expect(container.querySelector('.avwrap')?.classList.contains('lost')).toBe(true);
    const tag = container.querySelector('.av > b.avtag');
    expect(tag?.textContent).toBe('LOST');
    expect(tag?.getAttribute('aria-hidden')).toBe('true');
    expect(container.querySelector('.av > span.vh')?.textContent).toBe('Lost');
  });

  it('keeps the ring and the hidden text, but no tag, under 44 px', () => {
    const { container } = render(<Avatar {...base} size={43} lost />);
    expect(container.querySelector('.avwrap.lost')).not.toBeNull();
    expect(container.querySelector('.avtag')).toBeNull();
    expect(container.querySelector('span.vh')?.textContent).toBe('Lost');
  });

  // P1-4.4 (SPEC-petcare-003 5.9.4): with the care dot the tag needs 56 px.
  it('lost with the care dot: no tag at 44 px (ring and hidden Lost remain), the tag from 56 px', () => {
    const small = render(<Avatar {...base} size={44} lost dot="ok" />).container;
    expect(small.querySelector('.avtag')).toBeNull();
    expect(small.querySelector('.avwrap.lost')).not.toBeNull();
    expect(small.querySelector('.av > span.vh')?.textContent).toBe('Lost');
    cleanup();
    const mid = render(<Avatar {...base} size={55} lost dot="ok" />).container;
    expect(mid.querySelector('.avtag')).toBeNull();
    cleanup();
    const big = render(<Avatar {...base} size={56} lost dot="ok" />).container;
    expect(big.querySelector('.av > b.avtag')?.textContent).toBe('LOST');
  });

  it('lost without the care dot keeps the tag from 44 px', () => {
    const { container } = render(<Avatar {...base} size={44} lost />);
    expect(container.querySelector('.av > b.avtag')?.textContent).toBe('LOST');
  });

  it('marks a badge or a care dot, so the LOST text can move clear of it', () => {
    const plain = render(<Avatar {...base} size={96} lost />).container;
    expect(plain.querySelector('.avwrap.hasbadge, .avwrap.hasdot')).toBeNull();
    cleanup();
    const withBadge = render(<Avatar {...base} size={96} lost badge={<i />} />).container;
    expect(withBadge.querySelector('.avwrap.hasbadge')).not.toBeNull();
    cleanup();
    const withDot = render(<Avatar {...base} size={44} lost dot="ok" />).container;
    expect(withDot.querySelector('.avwrap.hasdot')).not.toBeNull();
  });

  it('adds the modifiers only to a lost avatar, so every other avatar keeps its old markup', () => {
    const { container } = render(<Avatar {...base} size={96} badge={<i />} dot="ok" />);
    expect(container.querySelector('.avwrap.hasbadge, .avwrap.hasdot')).toBeNull();
    expect(container.querySelector('.avwrap')?.getAttribute('class')).toBe('avwrap');
  });
});

// QA-52 (b), SPEC-petcare-003 5.7.1: the new-activity dot.
describe('Avatar fresh flag', () => {
  it('draws no dot by default', () => {
    const { container } = render(<Avatar {...base} size={56} />);
    expect(container.querySelector('.ndot')).toBeNull();
  });

  it('adds the dot (hidden from readers) and the hidden text', () => {
    const { container } = render(<Avatar {...base} size={56} fresh />);
    const dot = container.querySelector('.avwrap > i.ndot');
    expect(dot?.getAttribute('aria-hidden')).toBe('true');
    expect(dot?.classList.contains('small')).toBe(false);
    expect(container.querySelector('.av > span.vh')?.textContent).toBe('New tag activity');
    expect(container.querySelector('.avwrap.lost')).toBeNull();
  });

  it('is small under 32 px, and can sit with the lost flag and the care dot', () => {
    const small = render(<Avatar {...base} size={30} fresh lost />).container;
    expect(small.querySelector('.ndot.small')).not.toBeNull();
    expect(small.querySelector('.avwrap.lost')).not.toBeNull();
    cleanup();
    const both = render(<Avatar {...base} size={56} fresh dot="ok" />).container;
    expect(both.querySelector('.sdot')).not.toBeNull();
    expect(both.querySelector('.ndot')).not.toBeNull();
  });
});

// QA-57 (b), SPEC-petcare-003 5.8.4: a pet that passed away.
describe('Avatar passed', () => {
  it('draws no halo by default', () => {
    const { container } = render(<Avatar {...base} size={56} />);
    expect(container.querySelector('.avwrap.passed')).toBeNull();
    expect(container.querySelector('.halo')).toBeNull();
  });

  it('adds the class, a decorative halo outside .av, and the hidden text', () => {
    const { container } = render(<Avatar {...base} size={56} passed />);
    expect(container.querySelector('.avwrap')?.classList.contains('passed')).toBe(true);
    const halo = container.querySelector('.avwrap > i.halo');
    expect(halo).not.toBeNull();
    expect(halo?.getAttribute('aria-hidden')).toBe('true');
    expect(container.querySelector('.av .halo')).toBeNull();
    expect(container.querySelector('.av > span.vh')?.textContent).toBe('Passed away');
  });

  it('leaves the hidden text out when a visible label follows (labelled)', () => {
    const { container } = render(<Avatar {...base} size={96} passed labelled />);
    expect(container.querySelector('.halo')).not.toBeNull();
    expect(container.querySelector('span.vh')).toBeNull();
  });

  it('uses a thinner halo under 32 px', () => {
    const small = render(<Avatar {...base} size={28} passed />).container;
    expect(small.querySelector('.halo.small')).not.toBeNull();
    cleanup();
    const big = render(<Avatar {...base} size={44} passed />).container;
    expect(big.querySelector('.halo.small')).toBeNull();
  });
});
